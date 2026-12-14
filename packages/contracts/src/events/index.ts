// El sobre de los eventos y el registro de todos los que existen. Un evento es el sobre más su
// `data`; en EventBridge, su nombre va en DetailType.
import { z } from 'zod';

import { UserInvited, UserJoined, UserRemoved } from './accounts';
import { CreditsPurchased, PaymentFailed, PlanChanged, TrialWillEnd } from './billing';
import {
  DocumentDeleted,
  DocumentFailed,
  DocumentIndexed,
  DocumentIndexFailed,
  DocumentIndexingProgress,
  DocumentReceived,
  DocumentTextExtracted,
} from './documents';
import {
  QuestionAnswered,
  QuestionDelayed,
  QuestionnaireApproved,
  QuestionnaireFailed,
  QuestionnaireParsed,
  QuestionnaireReady,
  QuestionnaireOutOfQuota,
  QuestionnaireReceived,
  QuestionnaireSubmitted,
  QuestionReceived,
} from './questionnaires';
import { QuotaRejected, QuotaReserved, QuotaWarning } from './usage';

export { UserInvited, UserJoined, UserRemoved } from './accounts';
export { CreditsPurchased, PaymentFailed, PlanChanged, TrialWillEnd } from './billing';
export {
  DocumentDeleted,
  DocumentFailed,
  DocumentIndexed,
  DocumentIndexFailed,
  DocumentIndexingProgress,
  DocumentReceived,
  DocumentText,
  DocumentTextExtracted,
} from './documents';
export {
  QuestionAnswered,
  QuestionDelayed,
  QuestionnaireApproved,
  QuestionnaireFailed,
  QuestionnaireParsed,
  QuestionnaireReady,
  QuestionnaireOutOfQuota,
  QuestionnaireReceived,
  QuestionnaireSubmitted,
  QuestionReceived,
} from './questionnaires';
export { QuotaRejected, QuotaReserved, QuotaWarning } from './usage';

/** Lo que lleva todo evento además de su `data`. */
export const EventEnvelope = z.object({
  eventId: z.string().min(1),
  occurredAt: z.iso.datetime(),
  companyId: z.string().min(1),
  actorId: z.string().nullable(), // quién lo provocó, si se sabe
  correlationId: z.string().min(1), // el mismo en todos los servicios por los que pasa un flujo
  version: z.literal(1),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

/** Todos los eventos, por nombre: con esto se valida su `data` al publicar y al recibir. */
export const Events = {
  DocumentReceived,
  DocumentTextExtracted,
  DocumentDeleted,
  DocumentFailed,
  DocumentIndexingProgress,
  DocumentIndexed,
  DocumentIndexFailed,
  QuestionnaireReceived,
  QuestionnaireParsed,
  QuestionReceived,
  QuestionAnswered,
  QuestionDelayed,
  QuestionnaireReady,
  QuestionnaireApproved,
  QuestionnaireFailed,
  UserInvited,
  UserJoined,
  UserRemoved,
  QuestionnaireSubmitted,
  QuestionnaireOutOfQuota,
  QuotaReserved,
  QuotaRejected,
  QuotaWarning,
  PlanChanged,
  CreditsPurchased,
  TrialWillEnd,
  PaymentFailed,
} as const;
export type EventType = keyof typeof Events;

/** Un evento recibido: el sobre, su tipo y su `data` ya validados. */
export type ReceivedEvent<T extends EventType> = EventEnvelope & {
  type: T;
  data: z.infer<(typeof Events)[T]>;
};

/** Un evento listo para publicar: el relay le pone eventId, occurredAt y version. */
export type OutgoingEvent = {
  [T in EventType]: {
    type: T;
    companyId: string;
    actorId: string | null;
    correlationId: string;
    data: z.infer<(typeof Events)[T]>;
  };
}[EventType];
