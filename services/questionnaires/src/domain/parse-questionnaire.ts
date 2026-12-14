// El parser: S3 avisa de que llegó un cuestionario, y aquí se leen sus preguntas. Un archivo malo
// acaba en FAILED con su motivo, sin reintentos. Un fallo pasajero de S3 o DynamoDB se relanza, y S3
// vuelve a llamar: reclamar vale desde PARSING y guardar las preguntas no pisa las ya guardadas.
import { questionnaireFile } from './keys';
import { QuestionnaireFileError, type QuestionsLayout, readQuestionnaire } from './parse';
import type { ParserDeps, QuestionnaireFormat, QuestionnaireRef } from './types';

type Outcome = { outcome: 'parsed' | 'failed' | 'skipped'; correlationId?: string };

export async function parseQuestionnaire(
  ref: QuestionnaireRef,
  format: QuestionnaireFormat,
  deps: ParserDeps,
): Promise<Outcome> {
  const claimed = await deps.claimQuestionnaire(ref);
  if (!claimed) {
    // Ya se procesó (S3 avisó otra vez) o ya no existe. Si fue un reintento tras un fallo justo al
    // cerrar (todas las respuestas llegaron antes), se cierra aquí; si no, no cambia nada.
    await deps.markReadyIfDone(ref);
    return { outcome: 'skipped' };
  }
  const { correlationId } = claimed;

  let questions: { row: number; text: string }[];
  let layout: QuestionsLayout;
  try {
    ({ questions, layout } = await readQuestionnaire(
      await deps.readFile(questionnaireFile(ref, format)),
      format,
    ));
  } catch (error) {
    if (!(error instanceof QuestionnaireFileError)) throw error;
    const failed = await deps.failQuestionnaire(ref, error.message);
    return { outcome: failed ? 'failed' : 'skipped', correlationId };
  }

  await deps.saveQuestions(claimed, questions);
  if (!(await deps.startAnswering(ref, questions.length, layout))) {
    return { outcome: 'skipped', correlationId };
  }
  // Las respuestas pueden llegar antes que esto (cada pregunta guardada ya sale a responderse), y
  // mientras estaba en PARSING nadie podía cerrarlo: si ya están todas, se cierra aquí.
  await deps.markReadyIfDone(ref);
  return { outcome: 'parsed', correlationId };
}
