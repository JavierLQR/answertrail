import { Pinecone } from '@pinecone-database/pinecone';

import type { Vector } from '../indexing/types';

/** El índice de Pinecone, con un namespace por empresa: lo de una empresa nunca se mezcla. */
export function createVectorIndex(apiKey: string, indexName: string) {
  const index = new Pinecone({ apiKey }).index<Vector['metadata']>(indexName);
  return {
    async upsert(namespace: string, vectors: Vector[]): Promise<void> {
      await index.namespace(namespace).upsert({ records: vectors });
    },

    async existingIds(namespace: string, ids: string[]): Promise<Set<string>> {
      const { records } = await index.namespace(namespace).fetch({ ids });
      return new Set(Object.keys(records ?? {}));
    },

    /** Borra estos ids (de 1.000 en 1.000, el máximo de Pinecone). */
    async deleteVectors(namespace: string, ids: string[]): Promise<void> {
      for (let start = 0; start < ids.length; start += 1000) {
        await index.namespace(namespace).deleteMany({ ids: ids.slice(start, start + 1000) });
      }
    },

    /** Borra todos los vectores cuyo id empieza por `prefix` (listar por prefijo vale en serverless). */
    async deleteByPrefix(namespace: string, prefix: string): Promise<void> {
      const vectors = index.namespace(namespace);
      let paginationToken: string | undefined;
      do {
        const page = await vectors.listPaginated({ prefix, paginationToken });
        const ids = (page.vectors ?? []).flatMap((vector) => (vector.id ? [vector.id] : []));
        if (ids.length > 0) await vectors.deleteMany({ ids });
        paginationToken = page.pagination?.next;
      } while (paginationToken);
    },
  };
}
