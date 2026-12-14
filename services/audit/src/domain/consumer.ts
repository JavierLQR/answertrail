// El consumer de audit: cada evento auditable deja una entrada en el historial de su empresa, una
// sola vez aunque llegue repetido. De paso, aprende los nombres de quien actúa: las personas
// (UserJoined) y las llaves (ApiKeyCreated, que actúan como key:<keyId>).
import type { AuditedEvent, ReceivedEvent } from '@answertrail/contracts';

import type { AuditStore } from './types';

export async function handleAuditEvent(
  event: ReceivedEvent<AuditedEvent>,
  store: AuditStore,
): Promise<'saved' | 'repeated' | 'known'> {
  const { companyId } = event;
  if (event.type === 'UserJoined') {
    const { userId, name } = event.data as ReceivedEvent<'UserJoined'>['data'];
    await store.saveActor({ companyId, actorId: userId, name, kind: 'person' });
    // Quien entra de verdad lo firma el relay con la propia persona. publish-users.sh publica a
    // las que ya estaban sin autor: de esas solo se aprende el nombre.
    if (event.actorId !== userId) return 'known';
  }
  if (event.type === 'ApiKeyCreated') {
    const { keyId, name } = event.data as ReceivedEvent<'ApiKeyCreated'>['data'];
    await store.saveActor({ companyId, actorId: `key:${keyId}`, name, kind: 'key' });
  }
  const saved = await store.saveEntry({
    companyId,
    eventId: event.eventId,
    occurredAt: event.occurredAt,
    type: event.type,
    actorId: event.actorId,
    correlationId: event.correlationId,
    data: event.data as Record<string, unknown>,
  });
  return saved ? 'saved' : 'repeated';
}
