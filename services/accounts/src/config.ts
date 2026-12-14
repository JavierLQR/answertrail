import { z } from 'zod';

/** Las variables de entorno de la Lambda `api`; las pone Terraform. */
export const AccountsConfig = z.object({
  TABLE_NAME: z.string(),
  JWT_PRIVATE_KEY_PARAM: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
  GOOGLE_CLIENT_ID: z.string(),
  COOKIE_SECURE: z.stringbool(),
  COOKIE_PATH_PREFIX: z.string().default('/api'),
});

/** El authorizer solo necesita la clave pública. */
export const AuthorizerConfig = z.object({ JWT_PUBLIC_KEY_PARAM: z.string() });

/** El relay (el outbox): a qué bus publica. */
export const RelayConfig = z.object({ EVENT_BUS_NAME: z.string() });

/** accounts/limits: la tabla y su cola (los PlanChanged de billing). */
export const LimitsConfig = z.object({
  TABLE_NAME: z.string(),
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
});
