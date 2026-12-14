// Lo que necesitan el indexer y el answerer, de verdad: S3, Gemini, Pinecone y el bus. Gemini y Pinecone
// se preparan al primer uso: sin sus claves, el fallo sale con un motivo que se entiende.
import { publish } from '@answertrail/contracts/bus';
import { awsClientConfig, getParameter, lazy, logger } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { S3Client } from '@aws-sdk/client-s3';
import type { z } from 'zod';

import { createChat } from './ai/chat';
import { createEmbedder, createQueryEmbedder } from './ai/embeddings';
import { PermanentAiError } from './ai/errors';
import { createVectorIndex } from './ai/vectors';
import type { AnswererDeps } from './answering/types';
import type { AiConfig, AnswererConfig, IndexerConfig } from './config';
import type { IndexingDeps } from './indexing/types';
import { createTextStore } from './store/texts';

const NOT_CONFIGURED = 'la IA no está configurada (faltan las claves de Gemini o de Pinecone)';

async function readKey(name: string): Promise<string> {
  try {
    return await getParameter(name, { decrypt: true });
  } catch (error) {
    if (error instanceof Error && error.name === 'ParameterNotFound') {
      throw new PermanentAiError(NOT_CONFIGURED);
    }
    throw error;
  }
}

/** Las claves se leen una vez por contenedor, al primer uso (si falla, se reintenta). */
const aiKeys = (config: AiConfig) =>
  lazy(async () => {
    const [gemini, pinecone] = await Promise.all([
      readKey(config.GEMINI_API_KEY_PARAM),
      readKey(config.PINECONE_API_KEY_PARAM),
    ]);
    return { gemini, pinecone, vectors: createVectorIndex(pinecone, config.PINECONE_INDEX) };
  });

const publisher = (config: AiConfig) => {
  const eventBridge = new EventBridgeClient(awsClientConfig());
  const options = { eventBridge, busName: config.EVENT_BUS_NAME, source: 'answertrail.answering' };
  return { publish: (event: Parameters<typeof publish>[1]) => publish(options, event) };
};

export function createIndexingDeps(config: z.infer<typeof IndexerConfig>): IndexingDeps {
  // forcePathStyle: LocalStack en localhost necesita las URLs como host/bucket/archivo.
  const s3 = new S3Client({ ...awsClientConfig(), forcePathStyle: true });
  const keys = aiKeys(config);
  const ai = lazy(async () => {
    const { gemini, vectors } = await keys();
    return { embed: createEmbedder(gemini), vectors };
  });

  return {
    ...createTextStore(s3, config.DOCUMENTS_BUCKET),
    ...publisher(config),
    embed: async (texts) => (await ai()).embed(texts),
    upsert: async (namespace, vectors) => (await ai()).vectors.upsert(namespace, vectors),
    existingIds: async (namespace, ids) => (await ai()).vectors.existingIds(namespace, ids),
    deleteVectors: async (namespace, ids) => (await ai()).vectors.deleteVectors(namespace, ids),
    deleteByPrefix: async (namespace, prefix) => {
      try {
        await (await ai()).vectors.deleteByPrefix(namespace, prefix);
      } catch (error) {
        // Sin las claves no se puede borrar nada; si se quitaron después de indexar, que se note.
        if (error instanceof PermanentAiError)
          logger.warn('Sin IA: no se borran vectores', { namespace, prefix });
        throw error;
      }
    },
    now: () => new Date(),
  };
}

export function createAnswererDeps(config: z.infer<typeof AnswererConfig>): AnswererDeps {
  const keys = aiKeys(config);
  const ai = lazy(async () => {
    const { gemini, vectors } = await keys();
    // Sin esperas dentro del cliente: el answerer decide si la espera cabe en el tiempo que le queda.
    const waits = { rateLimitWaits: 0 };
    return {
      embedQuery: createQueryEmbedder(gemini, waits),
      vectors,
      chat: createChat(gemini, config.GEMINI_CHAT_MODEL, waits),
    };
  });

  return {
    ...publisher(config),
    search: async (namespace, query, k) => {
      const { embedQuery, vectors } = await ai();
      return vectors.query(namespace, await embedQuery(query), k);
    },
    evaluate: async (question, chunks) => (await ai()).chat.evaluate(question, chunks),
    answer: async (question, chunks) => (await ai()).chat.answer(question, chunks),
    reformulate: async (question, tried) => (await ai()).chat.reformulate(question, tried),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
