import type { WebhookDelivery } from '@answertrail/contracts';

// Los motivos que da notifications cuando el receptor no llegó a responder.
const REASONS: Record<string, string> = {
  timeout: 'Sin respuesta en 5 s',
  'blocked-address': 'Apunta a una dirección privada: no se envió',
  ECONNREFUSED: 'Conexión rechazada',
  ENOTFOUND: 'El dominio no existe',
};

/** Cómo se enseña el resultado de un intento: su código o su motivo, y si se entregó (2xx). */
export function deliveryResult({ status, error }: WebhookDelivery): { text: string; ok: boolean } {
  if (status === null) return { text: REASONS[error ?? ''] ?? error ?? 'Error', ok: false };
  const redirect = status >= 300 && status < 400 ? ' (las redirecciones no se siguen)' : '';
  return { text: `HTTP ${status}${redirect}`, ok: status >= 200 && status < 300 };
}
