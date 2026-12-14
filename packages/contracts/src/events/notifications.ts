// Los eventos de notifications (fase 4): el webhook vive en SSM, así que lo publica la API directo.
import { z } from 'zod';

/** Un admin guardó, quitó o rotó el secreto del webhook de su empresa (nunca lleva el secreto). */
export const WebhookChanged = z.object({
  action: z.enum(['saved', 'deleted', 'secret-rotated']),
  url: z.url().nullable(),
});
