import { z } from 'zod';

/** La Lambda `consumer`: su cola, la tabla y el bus en el que publica la respuesta de la saga. */
export const ConsumerConfig = z.object({
  QUEUE_URL: z.string(),
  DLQ_URL: z.string(),
  TABLE_NAME: z.string(),
  EVENT_BUS_NAME: z.string(),
});

/** La Lambda `api` (GET /usage): la tabla y la clave pública de las sesiones. */
export const ApiConfig = z.object({
  TABLE_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
});
