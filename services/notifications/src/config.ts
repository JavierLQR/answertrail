import { z } from 'zod';

/** La Lambda `live`: su cola y dónde están las claves de Pusher. */
export const LiveConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  PUSHER_PARAM: z.string(),
});

/**
 * La Lambda `api`: la clave pública de las sesiones, dónde están las claves de Pusher y las
 * suscripciones de webhook (<prefijo><companyId>), y si valen las URLs de desarrollo.
 */
export const ApiConfig = z.object({
  TABLE_NAME: z.string(),
  /** El bus en el que se publica WebhookChanged (el historial, fase 4). */
  EVENT_BUS_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
  PUSHER_PARAM: z.string(),
  WEBHOOKS_PARAM_PREFIX: z.string(),
  ALLOW_LOCAL_WEBHOOKS: z.stringbool().default(false),
});

/**
 * La Lambda `sender`: su cola, la tabla del registro de entregas, dónde están las suscripciones y
 * si valen las URLs de desarrollo (los dominios de LocalStack resuelven a direcciones privadas).
 */
export const SenderConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  TABLE_NAME: z.string(),
  WEBHOOKS_PARAM_PREFIX: z.string(),
  ALLOW_LOCAL_WEBHOOKS: z.stringbool().default(false),
});
