// Contratos de la API de cuestionarios: los usan la API (para validar) y la web (para enviar y leer).
import { z } from 'zod';

import { DocumentId, UploadTicket } from './documents';

/** El tamaño máximo de un cuestionario (Excel o CSV). */
export const MAX_QUESTIONNAIRE_BYTES = 5 * 1024 * 1024;

/** `q_` más un ULID, que se ordena por fecha. */
export const QuestionnaireId = z
  .string()
  .regex(/^q_[0-9A-HJKMNP-TV-Z]{26}$/, 'id de cuestionario no válido');
export type QuestionnaireId = z.infer<typeof QuestionnaireId>;

/** El número de la pregunta en la hoja, con 4 cifras ("0042"): así se ordenan solas. */
export const QuestionId = z.string().regex(/^\d{4}$/, 'id de pregunta no válido');

/** PENDING (esperando el archivo) → PARSING → ANSWERING → READY → APPROVED, o FAILED. */
export const QuestionnaireStatus = z.enum([
  'PENDING',
  'PARSING',
  'ANSWERING',
  'READY',
  'APPROVED',
  'FAILED',
]);
export type QuestionnaireStatus = z.infer<typeof QuestionnaireStatus>;

/** PENDING (o WAITING, esperando la cuota de Gemini) → ANSWERED o TO_REVIEW → REVIEWED. */
export const QuestionStatus = z.enum(['PENDING', 'WAITING', 'ANSWERED', 'TO_REVIEW', 'REVIEWED']);
export type QuestionStatus = z.infer<typeof QuestionStatus>;

/** De dónde sale una respuesta: el documento y la página (los arma el sistema, nunca el modelo). */
export const Citation = z.object({
  documentId: DocumentId,
  documentName: z.string(),
  page: z.number().int().positive(),
});
export type Citation = z.infer<typeof Citation>;

export const QuestionView = z.object({
  id: QuestionId,
  row: z.number().int().positive(),
  text: z.string(),
  status: QuestionStatus,
  answer: z.string().nullable(),
  citations: z.array(Citation),
  reason: z.string().nullable(),
  nextAttemptAt: z.iso.datetime().nullable(),
});
export type QuestionView = z.infer<typeof QuestionView>;

export const QuestionnaireView = z.object({
  id: QuestionnaireId,
  fileName: z.string(),
  size: z.number().int(),
  format: z.enum(['xlsx', 'csv']),
  status: QuestionnaireStatus,
  total: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  toReview: z.number().int().nonnegative(),
  failureReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type QuestionnaireView = z.infer<typeof QuestionnaireView>;

/** GET /questionnaires/{id}: la cabecera y todas sus preguntas, en el orden de la hoja. */
export const QuestionnaireDetail = z.object({
  questionnaire: QuestionnaireView,
  questions: z.array(QuestionView),
});
export type QuestionnaireDetail = z.infer<typeof QuestionnaireDetail>;

export const QuestionnaireList = z.object({
  items: z.array(QuestionnaireView),
  nextCursor: QuestionnaireId.nullable(),
});
export type QuestionnaireList = z.infer<typeof QuestionnaireList>;

export const ListQuestionnairesQuery = z.object({ cursor: QuestionnaireId.optional() });
export type ListQuestionnairesQuery = z.infer<typeof ListQuestionnairesQuery>;

/** Lo que manda la web a POST /questionnaires/uploads antes de subir el archivo. */
export const CreateQuestionnaireUploadBody = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/\.(xlsx|csv)$/i, 'solo se aceptan Excel (.xlsx) o CSV'),
  size: z.number().int().min(1).max(MAX_QUESTIONNAIRE_BYTES),
});
export type CreateQuestionnaireUploadBody = z.infer<typeof CreateQuestionnaireUploadBody>;

/** La respuesta de POST /questionnaires/uploads: el cuestionario (PENDING) y su permiso de subida. */
export const QuestionnaireUploadTicket = z.object({
  questionnaire: QuestionnaireView,
  upload: UploadTicket.shape.upload,
});
export type QuestionnaireUploadTicket = z.infer<typeof QuestionnaireUploadTicket>;
