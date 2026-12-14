import { z } from 'zod';

/** Lo que comparten las Lambdas que usan la IA: su cola, el bus y dónde están las claves. */
const AiConfig = z.object({
  QUEUE_URL: z.string(),
  /** Su DLQ: ahí van directos los eventos que no cumplen su contrato. */
  DLQ_URL: z.string(),
  EVENT_BUS_NAME: z.string(),
  GEMINI_API_KEY_PARAM: z.string(),
  PINECONE_API_KEY_PARAM: z.string(),
  PINECONE_INDEX: z.string(),
});
export type AiConfig = z.infer<typeof AiConfig>;

/** Las variables de entorno del indexer; las pone Terraform. */
export const IndexerConfig = AiConfig.extend({
  /** El bucket de documents, donde está el text.json de cada documento. */
  DOCUMENTS_BUCKET: z.string(),
});

/** Las del answerer: además, el modelo de chat de Gemini. */
export const AnswererConfig = AiConfig.extend({ GEMINI_CHAT_MODEL: z.string() });
