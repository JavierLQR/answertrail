import { describe, expect, it } from 'vitest';

import { retryDelaySeconds, signatureHeader } from './signature';

// El vector oficial de Standard Webhooks: si firmamos igual, cualquier librería del estándar
// puede comprobar nuestros avisos.
const OFFICIAL = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};

describe('la firma de los webhooks', () => {
  it('firma igual que el vector oficial de Standard Webhooks', () => {
    const { secret, id, timestamp, body } = OFFICIAL;
    expect(signatureHeader([secret], id, timestamp, body)).toBe(OFFICIAL.signature);
  });

  it('con dos secretos (rotando), dos firmas separadas por un espacio, la nueva primero', () => {
    const { secret, id, timestamp, body } = OFFICIAL;
    const other = 'whsec_bnVldm8tc2VjcmV0by1kZS1wcnVlYmE=';
    const header = signatureHeader([other, secret], id, timestamp, body);
    const [first, second] = header.split(' ');
    expect(first).toBe(signatureHeader([other], id, timestamp, body));
    expect(second).toBe(OFFICIAL.signature);
  });

  it('las esperas: 30 s, 1 min, 2 min… doblando, y nunca más de 12 horas', () => {
    expect([1, 2, 3, 4, 9].map(retryDelaySeconds)).toEqual([30, 60, 120, 240, 7680]);
    expect(retryDelaySeconds(20)).toBe(43_200);
  });
});
