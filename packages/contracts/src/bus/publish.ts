// Publicar un evento directo en el bus, para quien no tiene tabla ni relay (answering).
import { randomUUID } from 'node:crypto';
import { logger } from '@answertrail/lambda';
import { PutEventsCommand, type PutEventsCommandOutput } from '@aws-sdk/client-eventbridge';

import type { OutgoingEvent } from '../events';
import { toEntry } from './entry';

export type EventBridgeLike = {
  send(command: PutEventsCommand): Promise<PutEventsCommandOutput>;
};

export async function publish(
  options: { eventBridge: EventBridgeLike; busName: string; source: string },
  event: OutgoingEvent,
): Promise<void> {
  const eventId = randomUUID();
  const entry = toEntry(options, event, { eventId, occurredAt: new Date().toISOString() });
  const result = await options.eventBridge.send(new PutEventsCommand({ Entries: [entry] }));
  if (result.FailedEntryCount) throw new Error(`EventBridge rechazó ${event.type}`);
  logger.info('Evento publicado', {
    type: event.type,
    eventId,
    correlationId: event.correlationId,
  });
}
