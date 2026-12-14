// Dependencias de mentira para los tests del indexado: textos, vectores y eventos en memoria.
import type { DocumentText, OutgoingEvent } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import type { IndexingDeps, Vector } from './types';

export function fakeDeps(texts: Record<string, DocumentText> = {}) {
  const namespaces = new Map<string, Map<string, Vector>>();
  const published: OutgoingEvent[] = [];
  const retries: number[] = [];

  const deps: IndexingDeps = {
    async readText(key) {
      return texts[key];
    },
    async textExists(key) {
      return key in texts;
    },
    async embed(chunks) {
      return chunks.map((text) => [text.length, 1]); // deterministas: el mismo texto, el mismo vector
    },
    async upsert(namespace, vectors) {
      const index = namespaces.get(namespace) ?? new Map<string, Vector>();
      for (const vector of vectors) index.set(vector.id, vector);
      namespaces.set(namespace, index);
    },
    async existingIds(namespace, ids) {
      const index = namespaces.get(namespace);
      return new Set(ids.filter((id) => index?.has(id)));
    },
    async deleteVectors(namespace, ids) {
      for (const id of ids) namespaces.get(namespace)?.delete(id);
    },
    async deleteByPrefix(namespace, prefix) {
      const index = namespaces.get(namespace);
      for (const id of [...(index?.keys() ?? [])]) if (id.startsWith(prefix)) index?.delete(id);
    },
    async publish(event) {
      published.push(event);
    },
    now: () => new Date('2026-12-13T12:00:00Z'),
  };

  const requeued: number[] = [];
  const delivery = (
    receiveCount = 1,
    more: { errorCount?: number; remainingMs?: number } = {},
  ): Delivery => ({
    receiveCount,
    errorCount: more.errorCount ?? 0,
    remainingMs: () => more.remainingMs ?? Number.POSITIVE_INFINITY,
    retryIn: async (seconds) => {
      retries.push(seconds);
    },
    retryAfterError: async (delaySeconds) => {
      requeued.push(delaySeconds);
    },
  });

  return { deps, texts, namespaces, published, retries, requeued, delivery };
}
