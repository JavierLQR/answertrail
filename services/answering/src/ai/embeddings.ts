// Los embeddings de Gemini: los trozos de los documentos al indexar (RETRIEVAL_DOCUMENT) y la consulta
// al buscar (RETRIEVAL_QUERY). Los dos en el mismo espacio de 768 dimensiones, el del índice.
import { z } from 'zod';

import { createGemini, type GeminiOptions } from './gemini';

const MODEL = 'gemini-embedding-001';
/** El tamaño del índice de Pinecone. */
const DIMENSIONS = 768;

const EmbedResponse = z.object({ embeddings: z.array(z.object({ values: z.array(z.number()) })) });

function createEmbed(apiKey: string, taskType: string, options: GeminiOptions) {
  const gemini = createGemini(apiKey, options);
  return async (texts: string[]): Promise<number[][]> => {
    const requests = texts.map((text) => ({
      model: `models/${MODEL}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: DIMENSIONS,
    }));
    const { embeddings } = await gemini(MODEL, 'batchEmbedContents', { requests }, EmbedResponse);
    if (embeddings.some(({ values }) => values.length !== DIMENSIONS)) {
      throw new Error(`Gemini devolvió vectores que no son de ${DIMENSIONS}`);
    }
    return embeddings.map(({ values }) => values);
  };
}

/** Los vectores de los trozos de un documento, para guardarlos en el índice. */
export const createEmbedder = (apiKey: string, options: GeminiOptions = {}) =>
  createEmbed(apiKey, 'RETRIEVAL_DOCUMENT', options);

/** El vector de una consulta, para buscar en el índice. */
export function createQueryEmbedder(apiKey: string, options: GeminiOptions = {}) {
  const embed = createEmbed(apiKey, 'RETRIEVAL_QUERY', options);
  return async (query: string): Promise<number[]> => (await embed([query]))[0]!;
}
