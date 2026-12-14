// El envío por Brevo (su API REST de correos transaccionales), con fetch: un solo endpoint no pide
// un SDK. En dev va en sandbox (X-Sib-Sandbox: drop): Brevo valida el correo y no lo entrega.
import { z } from 'zod';

import { type OutgoingEmail, PermanentEmailError, type SendResult } from './domain/types';

const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

// Lo que se lee de sus respuestas, validado: una respuesta rara nunca rompe un envío ya aceptado.
const Accepted = z.object({ messageId: z.string().optional() });
const Refused = z.object({ code: z.string().optional() });

type BrevoConfig = { apiKey: string | null; senderEmail: string; sandbox: boolean };

/** El JSON de un texto, o null si no lo es. */
function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createBrevoSender(config: BrevoConfig, fetchImpl: typeof fetch = fetch) {
  return async (email: OutgoingEmail): Promise<SendResult> => {
    // Sin clave todo funciona igual, y el registro dice por qué no salió.
    if (!config.apiKey) return { status: 'SKIPPED', reason: 'no-key' };
    const headers: Record<string, string> = { idempotencyKey: email.idempotencyKey };
    if (config.sandbox) headers['X-Sib-Sandbox'] = 'drop';
    if (email.unsubscribeUrl) {
      // La baja de un clic (RFC 8058): Gmail y Yahoo la enseñan junto al remitente.
      headers['List-Unsubscribe'] = `<${email.unsubscribeUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': config.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: config.senderEmail, name: 'AnswerTrail' },
        to: [{ email: email.to.email, ...(email.to.name && { name: email.to.name }) }],
        subject: email.subject,
        htmlContent: email.html,
        headers,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const sentAs = config.sandbox ? ('SANDBOX' as const) : ('SENT' as const);
    const text = await response.text().catch(() => '');
    if (response.ok) {
      const accepted = Accepted.safeParse(json(text));
      const messageId = accepted.success ? accepted.data.messageId : undefined;
      return messageId ? { status: sentAs, messageId } : { status: sentAs };
    }
    // Ya lo aceptó antes con esta clave (un reintento): está enviado.
    const refused = Refused.safeParse(json(text));
    if (refused.success && refused.data.code === 'duplicate_parameter') return { status: sentAs };
    // Un 4xx no lo arregla repetir (salvo 408 y 429); lo que explica Brevo nunca lleva la clave.
    const { status } = response;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      throw new PermanentEmailError(status, `Brevo ${status}: ${text.slice(0, 200)}`);
    }
    throw new Error(`Brevo ${status}`); // 408, 429 o 5xx: se reintenta
  };
}
