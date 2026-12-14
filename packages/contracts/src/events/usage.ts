// Los eventos de usage (fase 3): la respuesta de la saga del cupo y el aviso del 80 %.
import { z } from 'zod';

import { QuestionnaireId } from '../http/questionnaires';

/** Hay cupo para todas sus preguntas (del mes o de los créditos): ya se pueden responder. */
export const QuotaReserved = z.object({
  questionnaireId: QuestionnaireId,
  questions: z.number().int().positive(),
});

/** No hay cupo para todas: el cuestionario queda "sin cupo" (cuántas quedaban, para la web). */
export const QuotaRejected = z.object({
  questionnaireId: QuestionnaireId,
  questions: z.number().int().positive(),
  available: z.number().int().nonnegative(),
});

/** La empresa pasó del 80 % de sus preguntas del mes. */
export const QuotaWarning = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
});
