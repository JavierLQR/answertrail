// Solo para tests: un AuditStore en memoria, con las mismas reglas que la tabla (una entrada por
// eventId, del más nuevo al más viejo, de 25 en 25).
import type { Actor, AuditRecord, AuditStore } from './types';

const sortKey = (record: AuditRecord) => `${record.occurredAt}#${record.eventId}`;

export function fakeAuditStore() {
  const entries = new Map<string, AuditRecord>();
  const actors = new Map<string, Actor>();
  const store: AuditStore = {
    saveEntry: async (record) => {
      const key = `${record.companyId}#${sortKey(record)}`;
      if (entries.has(key)) return false;
      entries.set(key, record);
      return true;
    },
    saveActor: async (actor) => {
      actors.set(`${actor.companyId}#${actor.actorId}`, actor);
    },
    listEntries: async (companyId, cursor) => {
      const all = [...entries.values()]
        .filter((record) => record.companyId === companyId && (!cursor || sortKey(record) < cursor))
        .sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
      const items = all.slice(0, 25);
      return { items, nextCursor: all.length > 25 ? sortKey(items[24]!) : null };
    },
    listActors: async (companyId) =>
      [...actors.values()].filter((actor) => actor.companyId === companyId),
  };
  return { store, entries, actors };
}
