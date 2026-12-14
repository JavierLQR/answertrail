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

/** Una invitación para Eva en Acme (INVITE# y su ficha EMAIL#) que caduca en `expiresAt`. */
const inviteEva = (deps: ReturnType<typeof fakeDepsWithAna>, expiresAt: number) =>
  deps.createInvite(
    { companyId: 'acme', email: 'eva@acme.com', role: 'member', invitedBy: 'u_1', expiresAt },
    0,
  );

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

  it('un email invitado entra: la invitación se acepta (con su nombre de Google y su rol)', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('Eva@Acme.com') });
    await inviteEva(deps, 1_000_001);
    const session = await loginWithGoogle('id-token', deps);
    const email = deps.state.emails.get('eva@acme.com');
    expect(email).toMatchObject({ kind: 'user', companyId: 'acme' });
    const userId = email?.kind === 'user' ? email.userId : '';
    expect(deps.state.users.get(`acme#${userId}`)).toEqual({
      companyId: 'acme',
      userId,
      email: 'eva@acme.com',
      name: 'Ana', // el nombre que da Google en estas pruebas
      role: 'member',
    });
    expect(session.accessToken).toBe(`signed:${userId}:acme:member`);
  });

  it('una invitación caducada no entra (aunque el TTL aún no la haya borrado): 403 invite-expired', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('eva@acme.com') });
    await inviteEva(deps, 1_000_000);
    await expect(loginWithGoogle('id-token', deps)).rejects.toMatchObject({
      status: 403,
      code: 'invite-expired',
    });
    expect(deps.state.users.size).toBe(1); // solo Ana
    expect(deps.state.invites.size).toBe(1); // la invitación sigue ahí: el admin la ve caducada
  });

  it('dos logins a la vez con la misma invitación: el que pierde entra como el usuario ya creado', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('eva@acme.com') });
    await inviteEva(deps, 2_000_000);
    const accept = deps.acceptInvite;
    // La otra pestaña acepta justo antes: esta transacción ya no encuentra la invitación.
    deps.acceptInvite = async (...args) => {
      await accept(...args);
      return undefined;
    };
    const session = await loginWithGoogle('id-token', deps);
    expect(session.accessToken).toMatch(/^signed:u_.+:acme:member$/);
  });

  it('una invitación que cambió mientras se aceptaba (otro rol): se vuelve a leer y entra con el nuevo', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('eva@acme.com') });
    await inviteEva(deps, 2_000_000);
    const getEmail = deps.getEmail;
    let reads = 0;
    // La lectura con la que se acepta (la segunda) es de justo antes de que el admin la cancelara y
    // la repitiera como admin: la transacción tiene que darse cuenta.
    deps.getEmail = async (email) => {
      const record = await getEmail(email);
      reads += 1;
      if (reads === 2) {
        await deps.deleteInvite('acme', 'eva@acme.com', 'u_1');
        await deps.createInvite(
          {
            companyId: 'acme',
            email: 'eva@acme.com',
            role: 'admin',
            invitedBy: 'u_1',
            expiresAt: 2_000_001,
          },
          0,
        );
      }
      return record;
    };
    const session = await loginWithGoogle('id-token', deps);
    expect(session.accessToken).toMatch(/:acme:admin$/);
  });

  it('email sin cuenta: 403 not-invited', async () => {
    const deps = fakeDepsWithAna({ verifyGoogleToken: google('otra@persona.com') });
    await expect(loginWithGoogle('id-token', deps)).rejects.toMatchObject({
      status: 403,
      code: 'not-invited',
    });
  });
});
