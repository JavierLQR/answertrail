// El indexer: corta el texto de un documento en trozos, genera sus embeddings con Gemini y los guarda
// en Pinecone, en el namespace de su empresa. Avisa del avance tras cada tanda y, al terminar, publica
// DocumentIndexed. Nunca deja el documento colgado: o termina, o espera la cuota, o se reencola
// contando el error, o publica el fallo (y borra lo que escribió, para que nadie lo cite).
import type { ReceivedEvent } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import { chunkPages } from './chunks';
import {
  OutOfTimeError,
  PermanentAiError,
  QuotaExceededError,
  RateLimitedError,
  shortReason,
} from '../ai/errors';
import type { Chunk, IndexingDeps } from './types';

const BATCH_SIZE = 10;
const QUOTA_WAIT_SECONDS = 60 * 60;
/** El límite por minuto que no se pasó esperando, o quedarse sin tiempo: vuelve en un minuto. */
const SHORT_WAIT_SECONDS = 60;
/** Errores (no esperas de cuota) que se aguantan: al tercero, el documento falla. */
const ERROR_ATTEMPTS = 3;
/** El maxReceiveCount de la cola: en esa entrega ya no se intenta, se cierra (ver abajo). */
const LAST_RECEIVE = 30;
/** Si a la Lambda le queda menos que esto, se corta y se reencola antes de que la maten. */
const TIME_MARGIN_MS = 30_000;

export async function indexDocument(
  event: ReceivedEvent<'DocumentTextExtracted'>,
  delivery: Delivery,
  deps: IndexingDeps,
): Promise<void> {
  const { documentId, fileName, textKey } = event.data;
  const namespace = event.companyId;
  const from = {
    companyId: event.companyId,
    actorId: event.actorId,
    correlationId: event.correlationId,
  };
  let chunks: Chunk[] = [];
  let done = 0;

  // Borra los vectores de este documento: los ids conocidos y, por si acaso, el prefijo.
  const removeVectors = async () => {
    try {
      if (chunks.length > 0)
        await deps.deleteVectors(
          namespace,
          chunks.map((chunk) => chunk.id),
        );
      await deps.deleteByPrefix(namespace, `${documentId}#`);
    } catch (error) {
      if (!(error instanceof PermanentAiError)) throw error; // sin IA no se escribió nada
    }
  };
  const fail = async (reason: string) => {
    await removeVectors();
    await deps.publish({ ...from, type: 'DocumentIndexFailed', data: { documentId, reason } });
  };

  // La última entrega posible no intenta nada: cierra el documento. Si los intentos anteriores murieron
  // por el timeout (sin llegar al catch), sin esto el mensaje acabaría en la DLQ y el documento, colgado.
  if (delivery.receiveCount >= LAST_RECEIVE)
    return await fail('se agotaron los intentos de indexarlo');

  try {
    // Defensa en profundidad: el texto tiene que ser el de este documento de esta empresa.
    if (textKey !== `companies/${event.companyId}/documents/${documentId}/text.json`) {
      throw new PermanentAiError('el evento apunta a un texto que no es el del documento');
    }
    const text = await deps.readText(textKey);
    if (!text) throw new PermanentAiError('no se encontró el texto del documento');
    chunks = await chunkPages(documentId, text.pages);

    for (let start = 0; start < chunks.length; start += BATCH_SIZE) {
      if (delivery.remainingMs() < TIME_MARGIN_MS) throw new OutOfTimeError();
      const batch = chunks.slice(start, start + BATCH_SIZE);
      // Retomar: los trozos que ya están (de un intento anterior) no se vuelven a calcular.
      const existing = await deps.existingIds(
        namespace,
        batch.map((chunk) => chunk.id),
      );
      const missing = batch.filter((chunk) => !existing.has(chunk.id));
      if (missing.length > 0) {
        const values = await deps.embed(missing.map((chunk) => chunk.text));
        await deps.upsert(
          namespace,
          missing.map((chunk, i) => ({
            id: chunk.id,
            values: values[i]!,
            metadata: { documentId, documentName: fileName, page: chunk.page, text: chunk.text },
          })),
        );
      }
      done += batch.length;
      await deps.publish({
        ...from,
        type: 'DocumentIndexingProgress',
        data: { documentId, done, total: chunks.length },
      });
    }

    // Si el documento se borró mientras se indexaba, sus vectores serían huérfanos: fuera.
    if (!(await deps.textExists(textKey))) return await removeVectors();
    await deps.publish({
      ...from,
      type: 'DocumentIndexed',
      data: { documentId, chunks: chunks.length },
    });
  } catch (error) {
    if (error instanceof PermanentAiError) return await fail(error.message);
    if (error instanceof RateLimitedError || error instanceof OutOfTimeError) {
      // Tampoco son fallos (el límite por minuto, o el tiempo que se fue en sus esperas): vuelve en
      // un minuto, sin gastar intentos de error. La entrega 30 lo acota.
      await delivery.retryIn(SHORT_WAIT_SECONDS);
      throw error;
    }
    if (error instanceof QuotaExceededError) {
      // No es un fallo: se espera una hora a que vuelva la cuota, sin gastar intentos de error.
      const waitingUntil = new Date(deps.now().getTime() + QUOTA_WAIT_SECONDS * 1000).toISOString();
      await deps.publish({
        ...from,
        type: 'DocumentIndexingProgress',
        data: { documentId, done, total: chunks.length, waitingUntil },
      });
      await delivery.retryIn(QUOTA_WAIT_SECONDS);
      throw error;
    }
    if (delivery.errorCount + 1 >= ERROR_ATTEMPTS) {
      return await fail(`no se pudo indexar: ${shortReason(error)}`);
    }
    // Un error más: una copia vuelve en un rato (30 s, 60 s…), y esta se da por buena.
    await delivery.retryAfterError(30 * 2 ** delivery.errorCount);
  }
}
