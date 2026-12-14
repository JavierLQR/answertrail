import type { PutEventsRequestEntry } from '@aws-sdk/client-eventbridge';

import { EventEnvelope, Events, type OutgoingEvent } from '../events';

/**
 * La entrada de EventBridge de un evento: su nombre va en DetailType, y el sobre con su `data` en
 * Detail. El evento entero se valida con su contrato antes de salir.
 */
export function toEntry(
  target: { source: string; busName: string },
  event: OutgoingEvent,
  envelope: { eventId: string; occurredAt: string },
): PutEventsRequestEntry {
  return {
    Source: target.source,
    DetailType: event.type,
    EventBusName: target.busName,
    Detail: JSON.stringify(
      EventEnvelope.extend({ data: Events[event.type] }).parse({
        ...envelope,
        companyId: event.companyId,
        actorId: event.actorId,
        correlationId: event.correlationId,
        version: 1,
        data: event.data,
      }),
    ),
  };
}
