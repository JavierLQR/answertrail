// Los eventos de cuestionarios y de sus respuestas: lo que lleva `data` en el sobre de cada uno.
import { z } from 'zod';

import { Citation, QuestionId, QuestionnaireId } from '../http/questionnaires';

/** Llegó el archivo y se empiezan a leer sus preguntas (la web pasa de "En cola" a "Leyendo"). */
export const QuestionnaireReceived = z.object({
  questionnaireId: QuestionnaireId,
  fileName: z.string().optional(),
});

/** Ya se leyeron sus preguntas: la web puede enseñar "0 de N". */
export const QuestionnaireParsed = z.object({
  questionnaireId: QuestionnaireId,
  total: z.number().int().positive(),
});

/**
 * Se leyeron sus preguntas y espera cupo (fase 3): usage lo reserva y contesta con QuotaReserved o
 * QuotaRejected.
 */
export const QuestionnaireSubmitted = z.object({
  questionnaireId: QuestionnaireId,
  questions: z.number().int().positive(),
});

/**
 * Se quedó sin cupo (fase 3): la web enseña "sin cupo" y ofrece el paquete. Lo publica
 * questionnaires al guardarlo, así quien lo lea después ya lo ve.
 */
export const QuestionnaireOutOfQuota = z.object({
  questionnaireId: QuestionnaireId,
  fileName: z.string().optional(),
});

/** Una pregunta por responder (una por evento): la recoge el answerer. */
export const QuestionReceived = z.object({
  questionnaireId: QuestionnaireId,
  questionId: QuestionId,
  text: z.string().min(1).max(2000),
});

/** El resultado de una pregunta: respondida con citas, o a revisar con el motivo. */
export const QuestionAnswered = z.object({
  questionnaireId: QuestionnaireId,
  questionId: QuestionId,
  status: z.enum(['ANSWERED', 'TO_REVIEW']),
  answer: z.string(),
  citations: z.array(Citation),
  reason: z.string().optional(),
  tokens: z.number().int().nonnegative(),
});

/** La pregunta espera a que vuelva la cuota diaria de Gemini. */
export const QuestionDelayed = z.object({
  questionnaireId: QuestionnaireId,
  questionId: QuestionId,
  reason: z.string(),
  nextAttemptAt: z.iso.datetime(),
});

/** Todas las preguntas tienen su resultado. */
export const QuestionnaireReady = z.object({
  questionnaireId: QuestionnaireId,
  answered: z.number().int().nonnegative(),
  toReview: z.number().int().nonnegative(),
  fileName: z.string().optional(),
});

/** Una persona lo aprobó: no queda nada por revisar (notifications avisa al sistema de la empresa). */
export const QuestionnaireApproved = z.object({
  questionnaireId: QuestionnaireId,
  fileName: z.string().optional(),
});

export const QuestionnaireFailed = z.object({
  questionnaireId: QuestionnaireId,
  reason: z.string(),
  fileName: z.string().optional(),
});

// Fase 4 (el historial): lo que hace una persona (o una llave) y antes no dejaba rastro.

/** Una persona revisó una pregunta (la corrigió o la aceptó). */
export const QuestionReviewed = z.object({
  questionnaireId: QuestionnaireId,
  questionId: QuestionId,
  row: z.number().int().positive(),
  fileName: z.string().optional(),
});

/** Alguien descargó el Excel respondido: una persona, o un sistema con su llave. */
export const QuestionnaireExported = z.object({
  questionnaireId: QuestionnaireId,
  fileName: z.string().optional(),
});
