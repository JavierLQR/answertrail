// Contratos del webhook de la empresa (solo admin): a qué URL se avisa, el secreto con que se firma
// y el registro de entregas.
import { z } from 'zod';

/**
 * PUT /webhook. Aquí solo la forma (http o https, 300 caracteres como mucho): que no apunte a una
 * dirección privada lo comprueba notifications, que es quien la llama.
 */
export const WebhookBody = z.object({ url: z.url({ protocol: /^https?$/ }).max(300) });
export type WebhookBody = z.infer<typeof WebhookBody>;

/** La suscripción como se enseña: nunca el secreto, solo su principio (`whsec_ab12…`). */
export const WebhookView = z.object({
  url: z.string(),
  secretPrefix: z.string(),
  secretCreatedAt: z.iso.datetime(),
  /** Tras rotar, hasta cuándo sigue firmando también el secreto anterior. */
  previousSecretExpiresAt: z.iso.datetime().nullable(),
});
export type WebhookView = z.infer<typeof WebhookView>;

/** GET /webhook. */
export const WebhookResponse = z.object({ webhook: WebhookView.nullable() });
export type WebhookResponse = z.infer<typeof WebhookResponse>;

/** PUT /webhook y POST /webhook/secret: `secret` solo cuando se acaba de crear (se ve una vez). */
export const WebhookSaved = z.object({ webhook: WebhookView, secret: z.string().nullable() });
export type WebhookSaved = z.infer<typeof WebhookSaved>;

/** Un intento de entrega: `status` si el receptor respondió; si no, `error`. */
export const WebhookDelivery = z.object({
  deliveryId: z.string(),
  eventType: z.string(),
  questionnaireId: z.string().nullable(),
  webhookId: z.string(),
  attempt: z.number().int().positive(),
  status: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable(),
  url: z.string(),
  createdAt: z.iso.datetime(),
});
export type WebhookDelivery = z.infer<typeof WebhookDelivery>;

/** GET /webhook/deliveries: las últimas, la más nueva primero. */
export const WebhookDeliveries = z.object({ items: z.array(WebhookDelivery) });
export type WebhookDeliveries = z.infer<typeof WebhookDeliveries>;
