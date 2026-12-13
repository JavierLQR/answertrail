// El sobre de los eventos y el registro de todos los que existen. Un evento es el sobre más su
// `data`; en EventBridge, su nombre va en DetailType.
import { z } from 'zod';

import { DocumentDeleted, DocumentFailed, DocumentTextExtracted } from './documents';

export { DocumentDeleted, DocumentFailed, DocumentText, DocumentTextExtracted } from './documents';

/** Lo que lleva todo evento además de su `data`. */
export const EventEnvelope = z.object({
  eventId: z.string(),
  occurredAt: z.iso.datetime(),
  companyId: z.string(),
  actorId: z.string().nullable(), // quién lo provocó, si se sabe
  correlationId: z.string(), // el mismo en todos los servicios por los que pasa un flujo
  version: z.literal(1),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

/** Todos los eventos, por nombre: con esto se valida su `data` al publicar y al recibir. */
export const Events = { DocumentTextExtracted, DocumentDeleted, DocumentFailed } as const;
export type EventType = keyof typeof Events;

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
