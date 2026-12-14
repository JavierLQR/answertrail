// Lo que necesita el indexado, de verdad: S3, Gemini, Pinecone y el bus. Gemini y Pinecone se preparan
// al primer uso: sin sus claves el texto se lee igual, y el fallo sale con un motivo que se entiende.
import { publish } from '@answertrail/contracts/bus';
import { awsClientConfig, getParameter, lazy, logger } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { S3Client } from '@aws-sdk/client-s3';
import type { z } from 'zod';

import { createEmbedder } from './ai/embeddings';
import { createVectorIndex } from './ai/vectors';
import type { IndexerConfig } from './config';
import { type IndexingDeps, PermanentIndexingError } from './indexing/types';
import { createTextStore } from './store/texts';

const NOT_CONFIGURED = 'la IA no está configurada (faltan las claves de Gemini o de Pinecone)';

async function readKey(name: string): Promise<string> {
  try {
    return await getParameter(name, { decrypt: true });
  } catch (error) {
    if (error instanceof Error && error.name === 'ParameterNotFound') {
      throw new PermanentIndexingError(NOT_CONFIGURED);
    }
    throw error;
  }
}

export function createIndexingDeps(config: z.infer<typeof IndexerConfig>): IndexingDeps {
  // forcePathStyle: LocalStack en localhost necesita las URLs como host/bucket/archivo.
  const s3 = new S3Client({ ...awsClientConfig(), forcePathStyle: true });
  const eventBridge = new EventBridgeClient(awsClientConfig());
  const ai = lazy(async () => {
    const [geminiKey, pineconeKey] = await Promise.all([
      readKey(config.GEMINI_API_KEY_PARAM),
      readKey(config.PINECONE_API_KEY_PARAM),
    ]);
    return {
      embed: createEmbedder(geminiKey),
      vectors: createVectorIndex(pineconeKey, config.PINECONE_INDEX),
    };
  });

  return {
    ...createTextStore(s3, config.DOCUMENTS_BUCKET),
    embed: async (texts) => (await ai()).embed(texts),
    upsert: async (namespace, vectors) => (await ai()).vectors.upsert(namespace, vectors),
    existingIds: async (namespace, ids) => (await ai()).vectors.existingIds(namespace, ids),
    deleteVectors: async (namespace, ids) => (await ai()).vectors.deleteVectors(namespace, ids),
    deleteByPrefix: async (namespace, prefix) => {
      try {
        await (await ai()).vectors.deleteByPrefix(namespace, prefix);
      } catch (error) {
        // Sin las claves no se puede borrar nada; si se quitaron después de indexar, que se note.
        if (error instanceof PermanentIndexingError)
          logger.warn('Sin IA: no se borran vectores', { namespace, prefix });
        throw error;
      }
    },
    publish: (event) =>
      publish(
        { eventBridge, busName: config.EVENT_BUS_NAME, source: 'answertrail.answering' },
        event,
      ),
    now: () => new Date(),
  };
}
