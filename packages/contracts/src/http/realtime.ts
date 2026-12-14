// Contratos del tiempo real: el permiso del canal (POST /realtime/auth) y los avisos que
// notifications/live manda por Pusher a la web. Los avisos son delgados (Pusher admite 10 KB): dicen
// qué cambió, y la web trae lo grande con su GET de siempre.
import { z } from 'zod';

import { DocumentId, DocumentStatus } from './documents';
import { QuestionId, QuestionnaireId, QuestionnaireStatus, QuestionStatus } from './questionnaires';

/** El canal privado de una empresa: solo lo puede escuchar quien tenga sesión en ella. */
export const companyChannel = (companyId: string) => `private-company-${companyId}`;

/** El único nombre de evento de Pusher: el tipo de aviso va dentro, en `kind`. */
export const LIVE_EVENT = 'update';

/** Lo que manda pusher-js al pedir el permiso de un canal. */
export const RealtimeAuthBody = z.object({
  socketId: z.string().regex(/^\d+\.\d+$/, 'socketId no válido'),
  channelName: z.string().min(1).max(200),
});
export type RealtimeAuthBody = z.infer<typeof RealtimeAuthBody>;

/** La firma del permiso, tal como la espera pusher-js. */
export const RealtimeAuth = z.object({ auth: z.string() });
export type RealtimeAuth = z.infer<typeof RealtimeAuth>;

export const LiveMessage = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('document'),
    documentId: DocumentId,
    status: DocumentStatus,
    done: z.number().int().nonnegative().optional(),
    total: z.number().int().nonnegative().optional(),
    waitingUntil: z.iso.datetime().optional(),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    kind: z.literal('questionnaire'),
    questionnaireId: QuestionnaireId,
    status: QuestionnaireStatus,
    total: z.number().int().positive().optional(),
    toReview: z.number().int().nonnegative().optional(),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    kind: z.literal('question'),
    questionnaireId: QuestionnaireId,
    questionId: QuestionId,
    status: QuestionStatus,
    nextAttemptAt: z.iso.datetime().optional(),
  }),
  // El uso del mes pasó del 80 % (fase 3): la web lo avisa y vuelve a pedir GET /usage.
  z.object({
    kind: z.literal('usage'),
    used: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
]);
export type LiveMessage = z.infer<typeof LiveMessage>;
