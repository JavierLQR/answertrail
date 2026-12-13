import { describe, expect, it, vi } from 'vitest';

import { fakeDepsWithAna } from './fake-deps';
import { loginWithGoogle } from './login';

// sha256('t1'), calculado a mano: el refresh se guarda por su huella, nunca en claro.
const HASH_T1 = '628b49d96dcde97a430dd4f597705899e09a968f793491e4b704cae33a40dc02';

const google =
  (email: string, emailVerified = true) =>
  async () => ({
    email,
    emailVerified,
    name: 'Ana',
  });

describe('loginWithGoogle', () => {
  it('entra con un email que existe: sesión con su empresa y su rol', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('ana@acme.com') });
    await expect(loginWithGoogle('id-token', deps)).resolves.toEqual({
      accessToken: 'signed:u_1:acme:admin',
      refreshToken: 't1',
    });
    expect(deps.state.refresh.get(HASH_T1)).toEqual({
      companyId: 'acme',
      userId: 'u_1',
      expiresAt: 1_604_800,
    });
  });

  it('normaliza el email: Ana@Acme.COM entra como ana@acme.com', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('Ana@Acme.COM') });
    await expect(loginWithGoogle('id-token', deps)).resolves.toMatchObject({
      accessToken: 'signed:u_1:acme:admin',
    });
  });

  it('email sin verificar: 403 email-not-verified, sin buscar el email', async () => {
    const getEmail = vi.fn();
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('ana@acme.com', false), getEmail });
    await expect(loginWithGoogle('id-token', deps)).rejects.toMatchObject({
      status: 403,
      code: 'email-not-verified',
    });
    expect(getEmail).not.toHaveBeenCalled();
  });

  it('email sin cuenta: 403 not-invited', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('otra@persona.com') });
    await expect(loginWithGoogle('id-token', deps)).rejects.toMatchObject({
      status: 403,
      code: 'not-invited',
    });
  });
});
