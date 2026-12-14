import { z } from 'zod';

/** Las variables de entorno del indexer; las pone Terraform. */
export const IndexerConfig = z.object({
  QUEUE_URL: z.string(),
  /** Su DLQ: ahí van directos los eventos que no cumplen su contrato. */
  DLQ_URL: z.string(),
  EVENT_BUS_NAME: z.string(),
  /** El bucket de documents, donde está el text.json de cada documento. */
  DOCUMENTS_BUCKET: z.string(),
  GEMINI_API_KEY_PARAM: z.string(),
  PINECONE_API_KEY_PARAM: z.string(),
  PINECONE_INDEX: z.string(),
});
