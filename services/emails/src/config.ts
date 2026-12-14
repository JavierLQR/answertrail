import { z } from 'zod';

/**
 * La Lambda `consumer`: su cola, la tabla, dónde están las claves de Brevo y el secreto de las
 * bajas, si Brevo va en sandbox (dev) y las URLs de los enlaces (la web y la página de la baja).
 */
export const ConsumerConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  TABLE_NAME: z.string(),
  BREVO_PARAM: z.string(),
  BREVO_SANDBOX: z.stringbool().default(true),
  UNSUBSCRIBE_SECRET_PARAM: z.string(),
  UNSUBSCRIBE_URL: z.url(),
  WEB_URL: z.url(),
});

/** La Lambda `api` (solo la baja): la tabla y el secreto con que se firman los enlaces. */
export const ApiConfig = z.object({
  TABLE_NAME: z.string(),
  UNSUBSCRIBE_SECRET_PARAM: z.string(),
});
