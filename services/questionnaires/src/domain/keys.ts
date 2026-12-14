import { QuestionnaireId } from '@answertrail/contracts';

import type { QuestionnaireFormat, QuestionnaireRef } from './types';

/** Dónde vive el archivo original de un cuestionario en S3. Lo de una empresa es un prefijo. */
export function questionnaireFile(ref: QuestionnaireRef, format: QuestionnaireFormat): string {
  return `companies/${ref.companyId}/questionnaires/${ref.questionnaireId}/original.${format}`;
}

/** Dónde se guarda el Excel exportado de un cuestionario. */
export function exportFile(ref: QuestionnaireRef): string {
  return `companies/${ref.companyId}/questionnaires/${ref.questionnaireId}/export.xlsx`;
}

/** El id de la pregunta n (desde 1): 4 cifras, así las preguntas se ordenan solas. */
export const questionId = (n: number) => String(n).padStart(4, '0');

// La empresa no se valida aquí: la clave la firmó la API con la empresa de la sesión.
const ORIGINAL = /^companies\/([^/]+)\/questionnaires\/([^/]+)\/original\.(xlsx|csv)$/;

/** De qué cuestionario es la clave de un aviso de S3. undefined si no es un original nuestro. */
export function parseQuestionnaireKey(
  key: string,
): { ref: QuestionnaireRef; format: QuestionnaireFormat } | undefined {
  let decoded: string;
  try {
    // S3 manda la clave codificada como en una URL, con los espacios como "+".
    decoded = decodeURIComponent(key.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
  const [, companyId, questionnaireId, format] = ORIGINAL.exec(decoded) ?? [];
  if (!companyId || !QuestionnaireId.safeParse(questionnaireId).success) return undefined;
  return {
    ref: { companyId, questionnaireId: questionnaireId! },
    format: format as QuestionnaireFormat,
  };
}
