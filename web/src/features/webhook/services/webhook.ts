// Las llamadas de "Webhook" a la API, validando con los contratos.
import {
  WebhookBody,
  WebhookDeliveries,
  WebhookResponse,
  WebhookSaved,
} from '@answertrail/contracts';

import { api } from '@/lib/api';

export const getWebhook = (): Promise<WebhookResponse> =>
  api('/webhook', { schema: WebhookResponse });

export const saveWebhook = (url: string): Promise<WebhookSaved> =>
  api('/webhook', { method: 'PUT', body: WebhookBody.parse({ url }), schema: WebhookSaved });

export const deleteWebhook = (): Promise<void> => api('/webhook', { method: 'DELETE' });

export const rotateSecret = (): Promise<WebhookSaved> =>
  api('/webhook/secret', { method: 'POST', schema: WebhookSaved });

export const listDeliveries = (): Promise<WebhookDeliveries> =>
  api('/webhook/deliveries', { schema: WebhookDeliveries });

/** El texto para la persona de cada error de "Webhook". */
export const WEBHOOK_ERRORS: Record<string, string> = {
  'invalid-webhook-url':
    'Esa URL no vale: tiene que ser https y no puede apuntar a localhost ni a una dirección privada.',
  'invalid-body': 'Escribe una URL completa (https://…), de 300 caracteres como mucho.',
  'webhook-not-found': 'Tu empresa ya no tiene webhook: recarga la página.',
};
