// Un cuestionario y el cupo del mes, en palabras: cuántas faltan cuando no hay cupo, y cómo se ve una
// pregunta retenida.
import {
  PACK_CREDITS,
  type QuestionnaireStatus,
  type QuestionStatus,
} from '@answertrail/contracts';

const AFTER = 'o cambiar de plan en Ajustes → Plan; después, reintenta.';

/** El aviso de "sin cupo": cuántas faltan y cuántos paquetes harían falta (si se sabe). */
export function noQuotaMessage(total: number, available: number | undefined): string {
  if (available === undefined) {
    return `Sin cupo: este mes no quedan preguntas para sus ${total}. Un admin puede comprar ${PACK_CREDITS} preguntas más ${AFTER}`;
  }
  const missing = total - available;
  const packs = Math.ceil(missing / PACK_CREDITS);
  const buy =
    packs === 1
      ? `el paquete de ${PACK_CREDITS} preguntas`
      : `${packs} paquetes de ${PACK_CREDITS}`;
  return `Sin cupo: tiene ${total} preguntas y este mes quedan ${available} (faltan ${missing}). Un admin puede comprar ${buy} ${AFTER}`;
}

/**
 * Con el cuestionario ya respondiéndose, una pregunta aún retenida (se está soltando) sale como
 * pendiente: "esperando cupo" ya no es verdad.
 */
export const shownQuestionStatus = (
  question: QuestionStatus,
  questionnaire: QuestionnaireStatus,
): QuestionStatus =>
  question === 'HELD' && questionnaire !== 'SUBMITTED' && questionnaire !== 'NO_QUOTA'
    ? 'PENDING'
    : question;
