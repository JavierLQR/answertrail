import { Pinecone } from '@pinecone-database/pinecone';
import { z } from 'zod';

import type { Vector } from '../indexing/types';

const ChunkMetadata = z.object({
  documentId: z.string(),
  documentName: z.string(),
  page: z.number().int().positive(),
  text: z.string(),
});

/** La metadata de los trozos encontrados, validada: lo que llega de fuera no se da por bueno. */
export function toFoundChunks(matches: { metadata?: unknown }[]): Vector['metadata'][] {
  return matches.flatMap((match) => {
    const parsed = ChunkMetadata.safeParse(match.metadata);
    return parsed.success ? [parsed.data] : [];
  });
}

/** El índice de Pinecone, con un namespace por empresa: lo de una empresa nunca se mezcla. */
export function createVectorIndex(apiKey: string, indexName: string) {
  const index = new Pinecone({ apiKey }).index<Vector['metadata']>(indexName);
  return {
    async upsert(namespace: string, vectors: Vector[]): Promise<void> {
      await index.namespace(namespace).upsert({ records: vectors });
    },

    /** Los topK trozos más parecidos al vector, con lo que se guardó de cada uno. */
    async query(namespace: string, vector: number[], topK: number): Promise<Vector['metadata'][]> {
      const { matches = [] } = await index
        .namespace(namespace)
        .query({ vector, topK, includeMetadata: true });
      return toFoundChunks(matches);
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
