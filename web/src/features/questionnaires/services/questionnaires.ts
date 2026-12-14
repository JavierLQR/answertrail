// Las llamadas de las páginas de cuestionarios a la API, validando con los contratos.
import {
  CreateQuestionnaireUploadBody,
  QuestionnaireDetail,
  QuestionnaireList,
  QuestionnaireUploadTicket,
} from '@answertrail/contracts';

import { ApiError, api } from '@/lib/api';

export function listQuestionnaires(cursor?: string): Promise<QuestionnaireList> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return api(`/questionnaires${query}`, { schema: QuestionnaireList });
}

export function getQuestionnaire(id: string): Promise<QuestionnaireDetail> {
  return api(`/questionnaires/${encodeURIComponent(id)}`, { schema: QuestionnaireDetail });
}

export function createUpload(
  body: CreateQuestionnaireUploadBody,
): Promise<QuestionnaireUploadTicket> {
  return api('/questionnaires/uploads', {
    method: 'POST',
    body: CreateQuestionnaireUploadBody.parse(body),
    schema: QuestionnaireUploadTicket,
  });
}

/**
 * Cancela una subida que no llegó a S3. false si la API dice que ya se está leyendo (409): el
 * archivo sí llegó, aunque el navegador viera un error.
 */
export async function cancelUpload(id: string): Promise<boolean> {
  try {
    await api(`/questionnaires/${encodeURIComponent(id)}`, { method: 'DELETE' });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return false;
    throw error;
  }
}
