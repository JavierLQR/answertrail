import type { QuestionnaireDetail, QuestionView } from '@answertrail/contracts';

import { ApiError } from '@/lib/api';
import { hasResult } from '@/lib/monotonic';

/** El cuestionario tras guardar una pregunta revisada: la pregunta, y el contador sacado de ellas. */
export function applyReviewed(
  detail: QuestionnaireDetail,
  reviewed: QuestionView,
): QuestionnaireDetail {
  const questions = detail.questions.map((question) =>
    question.id === reviewed.id ? reviewed : question,
  );
  return {
    questionnaire: {
      ...detail.questionnaire,
      done: questions.filter((question) => hasResult(question.status)).length,
      toReview: questions.filter((question) => question.status === 'TO_REVIEW').length,
    },
    questions,
  };
}

const MESSAGES: Record<string, string> = {
  'question-changed':
    'Otra persona la cambió mientras tanto: ya ves su versión; corrige sobre ella si hace falta.',
  'question-not-found': 'Esa pregunta ya no está disponible: recarga la página.',
  'questionnaire-approved': 'El cuestionario ya está aprobado.',
  'questions-to-review': 'Quedan preguntas por revisar.',
  'questionnaire-not-ready': 'El cuestionario todavía no está listo.',
  'questionnaire-too-wide': 'El cuestionario no tiene sitio para tres columnas más.',
  'invalid-body': 'La respuesta no puede quedar vacía ni pasar de 4.000 caracteres.',
};

/** El texto de un error de la API (o de la validación en el navegador), o `fallback`. */
function messageFor(error: Error, fallback: string): string {
  if (error.name === 'ZodError') return MESSAGES['invalid-body']!;
  return (error instanceof ApiError && MESSAGES[error.code]) || fallback;
}

/** El texto para la persona de un error al corregir o aprobar. */
export const reviewErrorMessage = (error: Error) =>
  messageFor(error, 'No se pudo guardar. Inténtalo de nuevo.');

/** El texto para la persona de un error al preparar el Excel. */
export const exportErrorMessage = (error: Error) =>
  messageFor(error, 'No se pudo preparar el Excel. Inténtalo de nuevo.');
