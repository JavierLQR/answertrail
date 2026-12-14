// El indexer: corta el texto de un documento en trozos, genera sus embeddings con Gemini y los guarda
// en Pinecone, en el namespace de su empresa. Avisa del avance tras cada tanda y, al terminar, publica
// DocumentIndexed. Nunca deja el documento colgado: o termina, o espera la cuota, o se reencola
// contando el error, o publica el fallo (y borra lo que escribió, para que nadie lo cite).
import type { ReceivedEvent } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import { chunkPages } from './chunks';
import { type Chunk, type IndexingDeps, PermanentIndexingError, QuotaExceededError } from './types';

const BATCH_SIZE = 10;
const QUOTA_WAIT_SECONDS = 60 * 60;
/** Errores (no esperas de cuota) que se aguantan: al tercero, el documento falla. */
const ERROR_ATTEMPTS = 3;
/** El maxReceiveCount de la cola: el último intento posible, también para las esperas de cuota. */
const LAST_RECEIVE = 30;
/** Si a la Lambda le queda menos que esto, se corta y se reencola antes de que la maten. */
const TIME_MARGIN_MS = 30_000;

class OutOfTimeError extends Error {
  constructor() {
    super('se acabó el tiempo de la Lambda');
  }
}

/** El primer renglón del error, corto: es lo que verá la persona en "Falló". */
const shortReason = (error: unknown) => {
  const line = (error instanceof Error ? error.message : String(error)).split('\n')[0]!.trim();
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
};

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
      if (!(error instanceof PermanentIndexingError)) throw error; // sin IA no se escribió nada
    }
  };
  const fail = async (reason: string) => {
    await removeVectors();
    await deps.publish({ ...from, type: 'DocumentIndexFailed', data: { documentId, reason } });
  };

  try {
    // Defensa en profundidad: el texto tiene que ser el de este documento de esta empresa.
    if (textKey !== `companies/${event.companyId}/documents/${documentId}/text.json`) {
      throw new PermanentIndexingError('el evento apunta a un texto que no es el del documento');
    }
    const text = await deps.readText(textKey);
    if (!text) throw new PermanentIndexingError('no se encontró el texto del documento');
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
    if (error instanceof PermanentIndexingError) return await fail(error.message);
    const last = delivery.receiveCount >= LAST_RECEIVE;
    if (error instanceof QuotaExceededError && !last) {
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
    if (last || delivery.errorCount + 1 >= ERROR_ATTEMPTS) {
      return await fail(`no se pudo indexar: ${shortReason(error)}`);
    }
    // Un error más: una copia vuelve en un rato (30 s, 60 s…), y esta se da por buena.
    await delivery.retryAfterError(30 * 2 ** delivery.errorCount);
  }
}
