// La lógica de la API de cuestionarios: subir (y cancelar la subida), listar y ver. No sabe nada de AWS ni de Nest. La empresa
// sale siempre de la sesión: el cuestionario de otra empresa no se encuentra (404).
import type { Principal } from '@answertrail/auth';
import type {
  CreateQuestionnaireUploadBody,
  ExportTicket,
  ReviewQuestionBody,
  QuestionnaireDetail,
  QuestionnaireList,
  QuestionnaireUploadTicket,
  QuestionnaireView,
  QuestionView,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { buildExport, ExportTooWideError } from './export';
import { readQuestionnaire } from './parse';
import { exportFile, questionnaireFile } from './keys';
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

/**
 * Una llave de API (`system`) solo ve lo que una persona ya aprobó: si se filtra, no enseña
 * borradores ni respuestas sin revisar.
 */
const notApproved = () =>
  new HttpError(
    403,
    'questionnaire-not-approved',
    'Con una llave de API solo se ven y se exportan los cuestionarios aprobados',
  );

/**
 * Una página de la lista. A una llave solo se le dan los aprobados de la página: puede recibir
 * menos de 25 (o ninguno) con `nextCursor`, y sigue pidiendo hasta que sea null.
 */
export async function listQuestionnaires(
  user: Principal,
  cursor: string | undefined,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireList> {
  const { items, nextCursor } = await deps.listQuestionnaires(user.companyId, cursor);
  const visible =
    user.role === 'system' ? items.filter((item) => item.status === 'APPROVED') : items;
  return { items: visible.map(toView), nextCursor };
}

/** La cabecera y todas sus preguntas. Primero la cabecera, con la empresa de la sesión: es el 404. */
export async function getQuestionnaire(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireDetail> {
  const record = await deps.getQuestionnaire({ companyId: user.companyId, questionnaireId });
  if (!record) throw notFound();
  if (user.role === 'system' && record.status !== 'APPROVED') throw notApproved();
  const questions = await deps.getQuestions(questionnaireId);
  return { questionnaire: toView(record), questions: questions.map(toQuestionView) };
}

/**
 * POST /questionnaires/{id}/retry: uno "sin cupo" vuelve a pedirlo (tras comprar el paquete o al
 * empezar el mes): pasa a SUBMITTED y el relay publica otra vez QuestionnaireSubmitted.
 */
export async function retryQuestionnaire(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireView> {
  const ref = { companyId: user.companyId, questionnaireId };
  const updated = await deps.resubmitQuestionnaire(ref);
  if (updated) return toView(updated);
  if (!(await deps.getQuestionnaire(ref, { consistent: true }))) throw notFound();
  throw new HttpError(409, 'questionnaire-not-blocked', 'El cuestionario no está sin cupo');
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

/** Aprueba un cuestionario listo, sin nada por revisar (Q5). Repetirlo responde lo mismo. */
export async function approveQuestionnaire(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<QuestionnaireView> {
  const ref = { companyId: user.companyId, questionnaireId };
  const approved = await deps.approveQuestionnaire(ref, user.userId, deps.now().toISOString());
  if (approved) return toView(approved);
  // No se pudo: el porqué está en la cabecera (con lectura fuerte: pudo cambiar hace un momento).
  const record = await deps.getQuestionnaire(ref, { consistent: true });
  if (!record) throw notFound();
  if (record.status === 'APPROVED') return toView(record);
  if (record.status === 'READY') {
    throw new HttpError(409, 'questions-to-review', 'Quedan preguntas por revisar');
  }
  throw new HttpError(409, 'questionnaire-not-ready', 'El cuestionario todavía no está listo');
}

/**
 * Exporta el cuestionario (Q6): el original con las respuestas, en S3, y su URL de descarga. Vale
 * listo o aprobado.
 */
export async function exportQuestionnaire(
  user: Principal,
  questionnaireId: string,
  deps: QuestionnairesDeps,
): Promise<ExportTicket> {
  const ref = { companyId: user.companyId, questionnaireId };
  // Lecturas fuertes: el Excel tiene que llevar lo último que se guardó.
  const record = await deps.getQuestionnaire(ref, { consistent: true });
  if (!record) throw notFound();
  // Un sistema (su llave) solo se lleva lo que una persona ya aprobó: el mismo 403 en cualquier
  // otro estado, así un ERP que pregunta de vez en cuando entiende un solo código.
  if (user.role === 'system' && record.status !== 'APPROVED') throw notApproved();
  if (record.status !== 'READY' && record.status !== 'APPROVED') {
    throw new HttpError(409, 'questionnaire-not-ready', 'El cuestionario todavía no está listo');
  }
  const [original, questions] = await Promise.all([
    deps.readFile(questionnaireFile(ref, record.format)),
    deps.getQuestions(questionnaireId, { consistent: true }),
  ]);
  // Los leídos antes del paso 6 no guardaron dónde estaban sus preguntas: se vuelve a mirar.
  const layout =
    record.sheet !== undefined
      ? { sheet: record.sheet, headerRow: record.headerRow ?? 0 }
      : await readQuestionnaire(original, record.format).then(
          ({ layout: found }) => found,
          () => undefined,
        );
  let bytes: Uint8Array;
  try {
    bytes = await buildExport(original, record.format, layout, questions);
  } catch (error) {
    if (!(error instanceof ExportTooWideError)) throw error;
    throw new HttpError(422, 'questionnaire-too-wide', error.message);
  }
  const key = exportFile(ref);
  await deps.writeExport(key, bytes);
  // Quién lo descargó y cuándo, para el historial (fase 4): una persona o un sistema con su llave.
  await deps.markExported(ref, user.userId, deps.now().toISOString());
  return deps.presignDownload(
    key,
    `${record.fileName.replace(/\.(xlsx|csv)$/i, '')}-respondido.xlsx`,
  );
}

/** Una persona corrige o acepta una pregunta (Q3): devuelve la pregunta guardada. */
export async function reviewQuestion(
  user: Principal,
  questionnaireId: string,
  questionId: string,
  body: ReviewQuestionBody,
  deps: QuestionnairesDeps,
): Promise<QuestionView> {
  const ref = { companyId: user.companyId, questionnaireId };
  const result = await deps.reviewQuestion(
    ref,
    questionId,
    body.answer,
    body.basedOn,
    user.userId,
    deps.now().toISOString(),
  );
  switch (result.outcome) {
    case 'reviewed':
      return toQuestionView(result.question);
    case 'not-found':
      throw new HttpError(
        404,
        'question-not-found',
        'No existe esa pregunta, o todavía no tiene respuesta',
      );
    case 'approved':
      throw new HttpError(409, 'questionnaire-approved', 'El cuestionario ya está aprobado');
    case 'changed':
      throw new HttpError(
        409,
        'question-changed',
        'Alguien la cambió mientras tanto: recarga la página',
      );
  }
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
    approvedBy: record.approvedBy ?? null,
    approvedAt: record.approvedAt ?? null,
    ...(record.status === 'NO_QUOTA' &&
      record.quotaAvailable !== undefined && { quotaAvailable: record.quotaAvailable }),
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
    reviewedBy: question.reviewedBy ?? null,
    reviewedAt: question.reviewedAt ?? null,
  };
}
