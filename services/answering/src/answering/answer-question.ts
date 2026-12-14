// El answerer: responde una pregunta con el grafo y publica el resultado. Nunca deja la pregunta
// colgada: o responde, o espera la cuota, o se reencola contando el error, o la deja por revisar.
import type { ReceivedEvent } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import {
  OutOfTimeError,
  PermanentAiError,
  QuotaExceededError,
  RateLimitedError,
  shortReason,
} from '../ai/errors';
import { answerGraph } from './graph';
import type { AnswererDeps } from './types';

const QUOTA_WAIT_SECONDS = 60 * 60;
/** El límite por minuto que no se pasa aquí, o quedarse sin tiempo: el mensaje vuelve en un minuto. */
const SHORT_WAIT_SECONDS = 60;
/** Cuántas veces se espera al límite por minuto dentro de una misma llamada. */
const RATE_LIMIT_WAITS = 3;
/** Errores (no esperas de cuota) que se aguantan: al tercero, la pregunta queda por revisar. */
const ERROR_ATTEMPTS = 3;
/** El maxReceiveCount de la cola: en esa entrega ya no se intenta, se cierra (ver abajo). */
const LAST_RECEIVE = 30;
/** Cada llamada a Gemini o a Pinecone corta a los 30 s: con menos que esto, no se empieza otra. */
const TIME_MARGIN_MS = 35_000;

export async function answerQuestion(
  event: ReceivedEvent<'QuestionReceived'>,
  delivery: Delivery,
  deps: AnswererDeps,
): Promise<void> {
  const { questionnaireId, questionId, text } = event.data;
  const from = {
    companyId: event.companyId,
    actorId: event.actorId,
    correlationId: event.correlationId,
  };
  const toReview = (reason: string) =>
    deps.publish({
      ...from,
      type: 'QuestionAnswered',
      data: {
        questionnaireId,
        questionId,
        status: 'TO_REVIEW',
        answer: '',
        citations: [],
        reason,
        tokens: 0,
      },
    });

  // La última entrega posible no intenta nada: cierra la pregunta. Si los intentos anteriores murieron
  // por el timeout (sin llegar al catch), sin esto el mensaje acabaría en la DLQ y la pregunta, colgada.
  if (delivery.receiveCount >= LAST_RECEIVE)
    return await toReview('se agotaron los intentos de responderla');

  // Cada llamada a la IA: solo si da tiempo (mejor reencolar que dejar que maten la Lambda a mitad),
  // y si Gemini pide esperar por su límite por minuto, se espera aquí cuando la espera cabe.
  const inTime =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      for (let waits = 0; ; waits += 1) {
        if (delivery.remainingMs() < TIME_MARGIN_MS) throw new OutOfTimeError();
        try {
          return await call(...args);
        } catch (error) {
          const fits =
            error instanceof RateLimitedError &&
            waits < RATE_LIMIT_WAITS &&
            delivery.remainingMs() - error.retryAfterMs >= TIME_MARGIN_MS;
          if (!fits) throw error;
          await deps.sleep(error.retryAfterMs);
        }
      }
    };
  const graph = answerGraph(
    {
      search: inTime(deps.search),
      evaluate: inTime(deps.evaluate),
      answer: inTime(deps.answer),
      reformulate: inTime(deps.reformulate),
    },
    event.companyId, // el namespace es la empresa: nunca se busca en los documentos de otra
  );

  try {
    const { result, tokens } = await graph.invoke({ question: text, query: text });
    await deps.publish({
      ...from,
      type: 'QuestionAnswered',
      data: { questionnaireId, questionId, ...result, tokens },
    });
  } catch (error) {
    if (error instanceof PermanentAiError) return await toReview(error.message);
    if (error instanceof RateLimitedError || error instanceof OutOfTimeError) {
      // Tampoco son fallos (el límite por minuto, o el tiempo que se fue en sus esperas): vuelve en
      // un minuto, sin gastar intentos de error. La entrega 30 lo acota.
      await delivery.retryIn(SHORT_WAIT_SECONDS);
      throw error;
    }
    if (error instanceof QuotaExceededError) {
      // No es un fallo: se espera una hora a que vuelva la cuota, sin gastar intentos de error.
      const nextAttemptAt = new Date(
        deps.now().getTime() + QUOTA_WAIT_SECONDS * 1000,
      ).toISOString();
      await deps.publish({
        ...from,
        type: 'QuestionDelayed',
        data: {
          questionnaireId,
          questionId,
          reason: 'se acabó la cuota diaria de la IA',
          nextAttemptAt,
        },
      });
      await delivery.retryIn(QUOTA_WAIT_SECONDS);
      throw error;
    }
    if (delivery.errorCount + 1 >= ERROR_ATTEMPTS) {
      return await toReview(`no se pudo responder: ${shortReason(error)}`);
    }
    // Un error más: una copia vuelve en un rato (30 s, 60 s…), y esta se da por buena.
    await delivery.retryAfterError(30 * 2 ** delivery.errorCount);
  }
}
