// La lógica de la API de cuestionarios: subir (y cancelar la subida), listar y ver. No sabe nada de AWS ni de Nest. La empresa
// sale siempre de la sesión: el cuestionario de otra empresa no se encuentra (404).
import type { Principal } from '@answertrail/auth';
import type {
  CreateQuestionnaireUploadBody,
  QuestionnaireDetail,
  QuestionnaireList,
  QuestionnaireUploadTicket,
  QuestionnaireView,
  QuestionView,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { questionnaireFile } from './keys';
import type { QuestionnaireRecord, QuestionnairesDeps, QuestionRecord } from './types';

/** Si el archivo no llega en un día, el TTL borra el cuestionario. */
const PENDING_TTL_SECONDS = 24 * 60 * 60;

/** Crea el cuestionario en PENDING y devuelve el permiso para subir su archivo directo a S3. */
export async function startUpload(
  user: Principal,
  body: CreateQuestionnaireUploadBody,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireUploadTicket> {
  const now = deps.now();
  const format = body.fileName.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
  const record: QuestionnaireRecord = {
    companyId: user.companyId,
    questionnaireId: deps.newQuestionnaireId(),
    fileName: body.fileName,
    size: body.size,
    format,
    status: 'PENDING',
    total: 0,
    done: 0,
    toReview: 0,
    uploadedBy: user.userId,
    correlationId: deps.newCorrelationId(),
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + PENDING_TTL_SECONDS,
  };
  await deps.createQuestionnaire(record);
  const upload = await deps.presignUpload(questionnaireFile(record, format), body.size, format);
  return { questionnaire: toView(record), upload };
}

export async function listQuestionnaires(
  user: Principal,
  cursor: string | undefined,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireList> {
  const { items, nextCursor } = await deps.listQuestionnaires(user.companyId, cursor);
  return { items: items.map(toView), nextCursor };
}

/** La cabecera y todas sus preguntas. Primero la cabecera, con la empresa de la sesión: es el 404. */
export async function getQuestionnaire(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireDetail> {
  const record = await deps.getQuestionnaire({ companyId: user.companyId, questionnaireId });
  if (!record) throw notFound();
  const questions = await deps.getQuestions(questionnaireId);
  return { questionnaire: toView(record), questions: questions.map(toQuestionView) };
}

/** Cancela una subida que no llegó a S3: solo mientras el cuestionario espera su archivo. */
export async function cancelUpload(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<void> {
  const ref = { companyId: user.companyId, questionnaireId };
  if (await deps.removePending(ref)) return;
  if (!(await deps.getQuestionnaire(ref))) throw notFound();
  throw new HttpError(409, 'questionnaire-not-pending', 'El cuestionario ya se está leyendo');
}

const notFound = () => new HttpError(404, 'questionnaire-not-found', 'No existe ese cuestionario');

function toView(record: QuestionnaireRecord): QuestionnaireView {
  return {
    id: record.questionnaireId,
    fileName: record.fileName,
    size: record.size,
    format: record.format,
    status: record.status,
    total: record.total,
    done: record.done,
    toReview: record.toReview,
    failureReason: record.failureReason ?? null,
    createdAt: record.createdAt,
  };
}

function toQuestionView(question: QuestionRecord): QuestionView {
  return {
    id: question.questionId,
    row: question.row,
    text: question.text,
    status: question.status,
    // Una pregunta por revisar puede venir sin borrador: "" se enseña como "sin respuesta".
    answer: question.answer || null,
    citations: question.citations ?? [],
    reason: question.reason ?? null,
    nextAttemptAt: question.nextAttemptAt ?? null,
  };
}
