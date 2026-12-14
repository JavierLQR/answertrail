import { z } from 'zod';

/** La Lambda `live`: su cola y dónde están las claves de Pusher. */
export const LiveConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  PUSHER_PARAM: z.string(),
});

/** La Lambda `api`: la clave pública de las sesiones y dónde están las claves de Pusher. */
export const RealtimeApiConfig = z.object({
  JWT_PUBLIC_KEY_PARAM: z.string(),
  PUSHER_PARAM: z.string(),
});
