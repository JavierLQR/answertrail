import { decodeJwt, exportPKCS8, exportSPKI, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createAccessTokenSigner,
  createAccessTokenVerifier,
  type Principal,
  type Verify,
} from './tokens';

const ana: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };
const rejected = { status: 401, code: 'invalid-token' };
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

let sign: (principal: Principal) => Promise<string>;
let signWithOtherKey: (principal: Principal) => Promise<string>;
let verify: Verify;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey;
  sign = createAccessTokenSigner(await exportPKCS8(pair.privateKey));
  verify = createAccessTokenVerifier(await exportSPKI(pair.publicKey));
  const other = await generateKeyPair('ES256', { extractable: true });
  signWithOtherKey = createAccessTokenSigner(await exportPKCS8(other.privateKey));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tokens de acceso', () => {
  it('firma y verifica: devuelve el mismo principal', async () => {
    expect(await verify(await sign(ana))).toEqual(ana);
  });

  it('el token vale 15 minutos', async () => {
    const { iat, exp } = decodeJwt(await sign(ana));
    expect(exp! - iat!).toBe(900);
  });

  it('rechaza un payload cambiado', async () => {
    const token = await sign(ana);
    const [header, , signature] = token.split('.');
    const forged = b64({ ...decodeJwt(token), companyId: 'evil' });
    await expect(verify(`${header}.${forged}.${signature}`)).rejects.toMatchObject(rejected);
  });

  it('rechaza otra clave', async () => {
    await expect(verify(await signWithOtherKey(ana))).rejects.toMatchObject(rejected);
  });

  it('rechaza alg none', async () => {
    const payload = decodeJwt(await sign(ana));
    await expect(verify(`${b64({ alg: 'none' })}.${b64(payload)}.`)).rejects.toMatchObject(
      rejected,
    );
  });

  it('rechaza un token caducado', async () => {
    const token = await sign(ana);
    const sixteenMinutesLater = Date.now() + 16 * 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(sixteenMinutesLater);
    await expect(verify(token)).rejects.toMatchObject(rejected);
  });

  it('rechaza otra audiencia', async () => {
    const token = await new SignJWT({ companyId: 'acme', role: 'admin' })
      .setProtectedHeader({ alg: 'ES256' })
      .setSubject('u_1')
      .setIssuer('answertrail')
      .setAudience('otra')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(privateKey);
    await expect(verify(token)).rejects.toMatchObject(rejected);
  });
});
