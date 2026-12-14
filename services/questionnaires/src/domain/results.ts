// questionnaires/results: lo que llega del answerer. Cada resultado se guarda una vez (la condición
// de la pregunta), y después se intenta cerrar el cuestionario.
import type { ReceivedEvent } from '@answertrail/contracts';

import type { ResultsDeps } from './types';

export async function questionAnswered(
  event: ReceivedEvent<'QuestionAnswered'>,
  deps: ResultsDeps,
): Promise<void> {
  const { questionnaireId, questionId, status, answer, citations, reason } = event.data;
  const ref = { companyId: event.companyId, questionnaireId };
  await deps.recordAnswer(ref, questionId, { status, answer, citations, reason });
  // También si ya estaba guardada: la primera entrega pudo caerse justo antes de cerrar.
  await deps.markReadyIfDone(ref);
}

export async function questionDelayed(
  event: ReceivedEvent<'QuestionDelayed'>,
  deps: ResultsDeps,
): Promise<void> {
  const { questionnaireId, questionId, reason, nextAttemptAt } = event.data;
  const ref = { companyId: event.companyId, questionnaireId };
  await deps.delayQuestion(ref, questionId, reason, nextAttemptAt);
}
