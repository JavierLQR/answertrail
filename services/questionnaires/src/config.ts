import { z } from 'zod';

/** Las variables de entorno de la Lambda `api`; las pone Terraform. */
export const QuestionnairesApiConfig = z.object({
  TABLE_NAME: z.string(),
  BUCKET_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
  /** La dirección de S3 que ve el navegador. En LocalStack, la de tu máquina; en AWS, ninguna. */
  UPLOADS_ENDPOINT: z.url().optional(),
});

/** El parser: la tabla y el bucket. */
export const ParserConfig = z.object({ TABLE_NAME: z.string(), BUCKET_NAME: z.string() });

/** El relay: a qué bus publica. */
export const RelayConfig = z.object({ EVENT_BUS_NAME: z.string() });

/** results: la tabla y su cola. */
export const ResultsConfig = z.object({
  TABLE_NAME: z.string(),
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
});

/** quota (la saga): la tabla y su cola. */
export const QuotaConfig = z.object({
  TABLE_NAME: z.string(),
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
});
