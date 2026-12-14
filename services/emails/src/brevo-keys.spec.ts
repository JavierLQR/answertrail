import { describe, expect, it } from 'vitest';

import { withKeyRefresh } from './brevo-keys';
import { PermanentEmailError } from './domain/types';

const email = {
  to: { email: 'eva@acme.com' },
  subject: 'Hola',
  html: '<p>Hola</p>',
  idempotencyKey: 'k',
};
const keys = (apiKey: string) => ({ apiKey, senderEmail: 'avisos@answertrail.test' });

/** Un Brevo de mentira que solo acepta `valid`. */
const brevoAccepting = (valid: string) => (current: { apiKey: string } | null) => async () => {
  if (current?.apiKey !== valid) throw new PermanentEmailError(401, 'Brevo 401: Key not found');
  return { status: 'SENT' as const };
};

describe('la clave de Brevo, leída de SSM', () => {
  it('si Brevo rechaza la clave en caché (la rotaron), se olvida, se lee otra vez y se reintenta una vez', async () => {
    const read = [keys('vieja'), keys('nueva')];
    let forgotten = 0;
    const send = withKeyRefresh(
      async () => read.shift() ?? null,
      () => void (forgotten += 1),
      brevoAccepting('nueva'),
    );
    await expect(send(email)).resolves.toEqual({ status: 'SENT' });
    expect(forgotten).toBe(1);
  });

  it('si la clave de SSM sigue siendo la misma (de verdad no vale), el 401 sale tal cual', async () => {
    const send = withKeyRefresh(
      async () => keys('mala'),
      () => undefined,
      brevoAccepting('otra'),
    );
    await expect(send(email)).rejects.toMatchObject({ status: 401 });
  });

  it('otro rechazo (un 400) no vuelve a leer la clave', async () => {
    let reads = 0;
    const send = withKeyRefresh(
      async () => {
        reads += 1;
        return keys('k');
      },
      () => undefined,
      () => async () => {
        throw new PermanentEmailError(400, 'Brevo 400: bad request');
      },
    );
    await expect(send(email)).rejects.toMatchObject({ status: 400 });
    expect(reads).toBe(1);
  });
});
