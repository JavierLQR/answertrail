import { z } from 'zod';

/** La Lambda `consumer`: su cola (los eventos auditables) y la tabla. */
export const ConsumerConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  TABLE_NAME: z.string(),
});

/** La Lambda `api` (GET /audit): la tabla y la clave pública de las sesiones. */
export const ApiConfig = z.object({
  TABLE_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
});
