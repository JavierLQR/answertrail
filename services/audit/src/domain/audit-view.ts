// GET /audit: el historial de la empresa de quien pregunta, del más nuevo al más viejo, con el
// nombre de quien actuó (de la copia de audit; uno que no conoce, sin nombre). Los hitos del sistema
// salen sin actor, aunque su evento lleve a quien subió el archivo: no fue quien lo hizo.
import type { Principal } from '@answertrail/auth';
import { type AuditActor, type AuditPage, isSystemEvent } from '@answertrail/contracts';

import type { AuditStore } from './types';

export async function listAudit(
  principal: Principal,
  cursor: string | undefined,
  store: AuditStore,
): Promise<AuditPage> {
  const [page, actors] = await Promise.all([
    store.listEntries(principal.companyId, cursor),
    store.listActors(principal.companyId),
  ]);
  const names = new Map(actors.map((actor) => [actor.actorId, actor.name]));
  const actorOf = (id: string): AuditActor => ({
    id,
    name: names.get(id) ?? null,
    kind: id.startsWith('key:') ? 'key' : 'person',
  });
  return {
    items: page.items.map((record) => ({
      id: record.eventId,
      type: record.type,
      occurredAt: record.occurredAt,
      actor: record.actorId && !isSystemEvent(record.type) ? actorOf(record.actorId) : null,
      data: record.data,
    })),
    nextCursor: page.nextCursor,
  };
}
