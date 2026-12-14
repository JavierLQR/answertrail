import { z } from 'zod';

/** Las variables de entorno de la Lambda `api`; las pone Terraform. */
export const DocumentsApiConfig = z.object({
  TABLE_NAME: z.string(),
  BUCKET_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
  /** La dirección de S3 que ve el navegador. En LocalStack, la de tu máquina; en AWS, ninguna. */
  UPLOADS_ENDPOINT: z.url().optional(),
});

/** El extractor: la tabla y el bucket. */
export const ExtractorConfig = z.object({ TABLE_NAME: z.string(), BUCKET_NAME: z.string() });

/** El relay: a qué bus publica. */
export const RelayConfig = z.object({ EVENT_BUS_NAME: z.string() });

/** documents/indexed: la tabla y su cola. */
export const IndexedConfig = z.object({
  TABLE_NAME: z.string(),
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
});

/** documents/limits: la tabla y su cola (los PlanChanged de billing). */
export const LimitsConfig = z.object({
  TABLE_NAME: z.string(),
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
});
