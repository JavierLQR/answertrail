import { describe, expect, it } from 'vitest';

import { createBrevoSender } from './brevo';
import { PermanentEmailError } from './domain/types';

type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown = { messageId: '<m1@brevo>' }) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const KEY = '6f1e2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b';
const message = {
  to: { email: 'eva@acme.com', name: 'Eva' },
  subject: 'Hola',
  html: '<p>Hola</p>',
  idempotencyKey: KEY,
};
const config = { apiKey: 'xkeysib-prueba', senderEmail: 'avisos@answertrail.test', sandbox: false };

describe('el cliente de Brevo', () => {
  it('POST /v3/smtp/email con la clave, el remitente, el destinatario y el HTML', async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    await expect(createBrevoSender(config, fetchImpl)(message)).resolves.toEqual({
      status: 'SENT',
      messageId: '<m1@brevo>',
    });
    const [call] = calls;
    expect(call?.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(call?.init.headers).toMatchObject({ 'api-key': 'xkeysib-prueba' });
    expect(JSON.parse(String(call?.init.body))).toEqual({
      sender: { email: 'avisos@answertrail.test', name: 'AnswerTrail' },
      to: [{ email: 'eva@acme.com', name: 'Eva' }],
      subject: 'Hola',
      htmlContent: '<p>Hola</p>',
      // Brevo no procesa dos veces un correo con la misma clave (30 minutos).
      headers: { idempotencyKey: KEY },
    });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('en sandbox (dev), Brevo lo valida y no lo entrega: SANDBOX', async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    const sent = await createBrevoSender({ ...config, sandbox: true }, fetchImpl)(message);
    expect(sent.status).toBe('SANDBOX');
    expect(JSON.parse(String(calls[0]?.init.body)).headers).toEqual({
      idempotencyKey: KEY,
      'X-Sib-Sandbox': 'drop',
    });
  });

  it('un correo opcional lleva List-Unsubscribe y la baja de un clic (RFC 8058)', async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    await createBrevoSender(
      config,
      fetchImpl,
    )({ ...message, unsubscribeUrl: 'https://x/baja?t=1' });
    expect(JSON.parse(String(calls[0]?.init.body)).headers).toEqual({
      idempotencyKey: KEY,
      'List-Unsubscribe': '<https://x/baja?t=1>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('sin clave: no llama a Brevo y lo dice (SKIPPED no-key)', async () => {
    const { fetchImpl, calls } = fakeFetch(201);
    await expect(
      createBrevoSender({ ...config, apiKey: null }, fetchImpl)(message),
    ).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'no-key',
    });
    expect(calls).toEqual([]);
  });

  it('ya lo aceptó con esa clave (duplicate_parameter): cuenta como enviado, no como fallo', async () => {
    const { fetchImpl } = fakeFetch(400, { code: 'duplicate_parameter', message: 'duplicate' });
    await expect(createBrevoSender(config, fetchImpl)(message)).resolves.toEqual({
      status: 'SENT',
    });
  });

  it('un 2xx con una respuesta rara (messageId que no es texto): enviado igual, sin messageId', async () => {
    const { fetchImpl } = fakeFetch(201, { messageId: 42 });
    await expect(createBrevoSender(config, fetchImpl)(message)).resolves.toEqual({
      status: 'SENT',
    });
  });

  it('los 4xx son permanentes (con su código), salvo 408 y 429; los 5xx, para reintentar', async () => {
    for (const status of [400, 401, 402, 403, 404, 409, 413, 422]) {
      const { fetchImpl } = fakeFetch(status, { code: 'unauthorized', message: 'Key not found' });
      await expect(
        createBrevoSender(config, fetchImpl)(message),
        String(status),
      ).rejects.toMatchObject({ name: 'PermanentEmailError', status });
    }
    for (const status of [408, 429, 500, 503]) {
      const { fetchImpl } = fakeFetch(status, {});
      const failure = createBrevoSender(config, fetchImpl)(message);
      await expect(failure, String(status)).rejects.toThrow(`Brevo ${status}`);
      await expect(failure).rejects.not.toBeInstanceOf(PermanentEmailError);
    }
  });
});
