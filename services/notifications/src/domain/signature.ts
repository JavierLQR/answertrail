// La firma de los avisos, según Standard Webhooks (standardwebhooks.com): un HMAC-SHA256 de
// "id.timestamp.cuerpo" con el secreto. El receptor la recalcula con su copia del secreto: si
// coincide, el aviso es nuestro y nadie lo cambió por el camino. El secreto nunca viaja.
import { createHmac } from 'node:crypto';

/** SQS no deja esconder un mensaje más de 12 horas. */
const MAX_DELAY_SECONDS = 43_200;
const BASE_DELAY_SECONDS = 30;

function sign(secret: string, id: string, timestamp: number, body: string): string {
  // El secreto es "whsec_" + base64: la clave son esos bytes.
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}

/**
 * La cabecera webhook-signature: "v1,<base64>" por cada secreto activo, separadas por un espacio.
 * Normalmente una; durante las 24 horas tras rotar, dos (la nueva primero).
 */
export function signatureHeader(
  secrets: readonly string[],
  id: string,
  timestamp: number,
  body: string,
): string {
  return secrets.map((secret) => `v1,${sign(secret, id, timestamp, body)}`).join(' ');
}

/** Cuánto esperar tras el intento `attempt` fallido: 30 s, 1 min, 2 min… hasta 12 horas. */
export function retryDelaySeconds(attempt: number): number {
  return Math.min(BASE_DELAY_SECONDS * 2 ** (attempt - 1), MAX_DELAY_SECONDS);
}
