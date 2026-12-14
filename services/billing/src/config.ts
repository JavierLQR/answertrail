import { z } from 'zod';

/** La Lambda `api`: la tabla, la clave pública de las sesiones, las claves de Stripe y la web. */
export const ApiConfig = z.object({
  TABLE_NAME: z.string(),
  JWT_PUBLIC_KEY_PARAM: z.string(),
  STRIPE_PARAM: z.string(),
  WEB_URL: z.url(),
});

/** La Lambda `relay`: el bus en el que publica los cambios de la tabla. */
export const RelayConfig = z.object({ EVENT_BUS_NAME: z.string() });
