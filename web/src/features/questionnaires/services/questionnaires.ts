// Las llamadas de las páginas de cuestionarios a la API, validando con los contratos.
import {
  CreateQuestionnaireUploadBody,
  ExportTicket,
  QuestionnaireDetail,
  QuestionnaireList,
  QuestionnaireUploadTicket,
  QuestionnaireView,
  QuestionView,
  ReviewQuestionBody,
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

const path = (id: string) => `/questionnaires/${encodeURIComponent(id)}`;

/**
 * Guarda la respuesta revisada de una pregunta (corregida o aceptada). `basedOn` es el `reviewedAt`
 * de la versión que se veía: si otra persona la cambió después, la API responde 409.
 */
export function reviewQuestion(
  id: string,
  questionId: string,
  answer: string,
  basedOn: string | null,
): Promise<QuestionView> {
  return api(`${path(id)}/questions/${encodeURIComponent(questionId)}`, {
    method: 'PATCH',
    body: ReviewQuestionBody.parse({ answer, basedOn }),
    schema: QuestionView,
  });
}

export function approveQuestionnaire(id: string): Promise<QuestionnaireView> {
  return api(`${path(id)}/approve`, { method: 'POST', schema: QuestionnaireView });
}

/** Uno "sin cupo" lo vuelve a pedir (tras comprar el paquete o cambiar de plan). */
export function retryQuestionnaire(id: string): Promise<QuestionnaireView> {
  return api(`${path(id)}/retry`, { method: 'POST', schema: QuestionnaireView });
}

/** Arma el Excel respondido y devuelve su URL de descarga. */
export function exportQuestionnaire(id: string): Promise<ExportTicket> {
  return api(`${path(id)}/export`, { method: 'POST', schema: ExportTicket });
}
