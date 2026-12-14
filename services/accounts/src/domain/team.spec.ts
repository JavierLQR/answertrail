import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { ana, fakeDepsWithAna } from './fake-deps';
import { hashToken } from './hash';
import { refreshSession } from './refresh';
import { cancelInvite, getTeam, invite, removeMember } from './team';

const admin: Principal = { userId: ana.userId, companyId: 'acme', role: 'admin' };
const bob = {
  companyId: 'acme',
  userId: 'u_2',
  email: 'bob@acme.com',
  name: 'Bob',
  role: 'member' as const,
};

/** Unas Deps con Ana (admin) y Bob (member) en Acme, en un plan sin límite de personas. */
function acme() {
  const deps = fakeDepsWithAna();
  deps.state.users.set(`acme#${bob.userId}`, bob);
  deps.state.emails.set(bob.email, { kind: 'user', companyId: 'acme', userId: bob.userId });
  deps.state.seatLimits.set('acme', null);
  return deps;
}

const eva = { email: 'eva@acme.com', role: 'member' as const };

describe('el límite de personas del plan', () => {
  it('free (sin límite guardado): solo el admin; invitar a alguien, 409 seat-limit y nada más', async () => {
    const deps = fakeDepsWithAna();
    await expect(invite(admin, eva, deps)).rejects.toMatchObject({
      status: 409,
      code: 'seat-limit',
    });
    expect(deps.state.invites.size).toBe(0);
    expect(deps.state.emails.has(eva.email)).toBe(false);
  });

  it('cuentan las personas y las invitaciones vigentes, no las caducadas', async () => {
    const deps = acme();
    deps.state.seatLimits.set('acme', 4);
    // Una invitación caducada (el reloj de las fakes marca 1.000.000 s) no ocupa sitio.
    deps.state.invites.set('acme#old@acme.com', {
      companyId: 'acme',
      email: 'old@acme.com',
      role: 'member',
      invitedBy: 'u_1',
      expiresAt: 999_999,
    });
    await invite(admin, eva, deps);
    await invite(admin, { email: 'leo@acme.com', role: 'member' }, deps);
    // Ana, Bob, Eva y Leo: el plan está lleno.
    await expect(
      invite(admin, { email: 'mia@acme.com', role: 'member' }, deps),
    ).rejects.toMatchObject({ status: 409, code: 'seat-limit' });
  });

  it('bajar de plan con más personas de las que permite: nadie sale y no deja invitar', async () => {
    const deps = acme();
    deps.state.seatLimits.set('acme', 1);
    const team = await getTeam(admin, deps);
    expect(team.users.map((user) => user.email).sort()).toEqual(['ana@acme.com', 'bob@acme.com']);
    await expect(invite(admin, eva, deps)).rejects.toMatchObject({
      status: 409,
      code: 'seat-limit',
    });
  });
});

describe('el equipo', () => {
  it('invitar: una invitación de 7 días con quién invitó; GET /team la enseña junto a las personas', async () => {
    const deps = acme();
    // El reloj de las fakes marca 1.000.000 s: 7 días después son 1.604.800 s.
    const expiresAt = new Date(1_604_800_000).toISOString();
    await expect(invite(admin, { email: 'eva@acme.com', role: 'member' }, deps)).resolves.toEqual({
      email: 'eva@acme.com',
      role: 'member',
      invitedBy: 'u_1',
      expiresAt,
    });
    // La invitación guarda los nombres para el correo (los publica el relay en UserInvited).
    expect(deps.state.invites.get('acme#eva@acme.com')).toMatchObject({
      invitedByName: 'Ana',
      companyName: 'Acme',
    });
    expect(deps.state.emails.get('eva@acme.com')).toEqual({
      kind: 'invite',
      companyId: 'acme',
      role: 'member',
      expiresAt: 1_604_800,
    });
    const team = await getTeam(admin, deps);
    expect(team.users.map((user) => user.email).sort()).toEqual(['ana@acme.com', 'bob@acme.com']);
    expect(team.invites).toEqual([
      { email: 'eva@acme.com', role: 'member', invitedBy: 'u_1', expiresAt },
    ]);
  });

  it('invitar un email que ya tiene cuenta o una invitación vigente: 409 email-taken', async () => {
    const deps = acme();
    await expect(
      invite(admin, { email: 'bob@acme.com', role: 'admin' }, deps),
    ).rejects.toMatchObject({ status: 409, code: 'email-taken' });
    await invite(admin, { email: 'eva@acme.com', role: 'member' }, deps);
    await expect(
      invite(admin, { email: 'eva@acme.com', role: 'admin' }, deps),
    ).rejects.toMatchObject({ status: 409, code: 'email-taken' });
  });

  it('una invitación caducada se puede repetir', async () => {
    const deps = acme();
    deps.state.emails.set('eva@acme.com', {
      kind: 'invite',
      companyId: 'acme',
      role: 'member',
      expiresAt: 999_999,
    });
    await expect(
      invite(admin, { email: 'eva@acme.com', role: 'admin' }, deps),
    ).resolves.toMatchObject({ role: 'admin' });
  });

  it('fase 4: cancelar una invitación o quitar a alguien apunta quién lo hizo', async () => {
    const deps = acme();
    await invite(admin, eva, deps);
    await cancelInvite(admin, eva.email, deps);
    expect(deps.state.deletedBy.get(`invite#${eva.email}`)).toBe('u_1');
    await removeMember(admin, bob.userId, deps);
    expect(deps.state.deletedBy.get(`user#${bob.userId}`)).toBe('u_1');
  });

  it('cancelar una invitación: desaparece; una que no existe, 404 invite-not-found', async () => {
    const deps = acme();
    await invite(admin, { email: 'eva@acme.com', role: 'member' }, deps);
    await cancelInvite(admin, 'Eva@Acme.com', deps);
    expect(deps.state.emails.has('eva@acme.com')).toBe(false);
    expect((await getTeam(admin, deps)).invites).toEqual([]);
    await expect(cancelInvite(admin, 'eva@acme.com', deps)).rejects.toMatchObject({
      status: 404,
      code: 'invite-not-found',
    });
  });

  it('quitar a alguien: sale del equipo, su email queda libre y su sesión no se renueva', async () => {
    const deps = acme();
    await deps.saveRefresh(hashToken('bob-refresh'), {
      companyId: 'acme',
      userId: bob.userId,
      expiresAt: 2_000_000,
    });
    await removeMember(admin, bob.userId, deps);
    expect((await getTeam(admin, deps)).users.map((user) => user.userId)).toEqual(['u_1']);
    expect(deps.state.emails.has(bob.email)).toBe(false);
    await expect(refreshSession('bob-refresh', deps)).rejects.toMatchObject({
      status: 401,
      code: 'user-removed',
    });
  });

  it('un admin quitado o rebajado no sigue con su JWT: 403 en todo el equipo', async () => {
    const deps = acme();
    // El JWT dice admin, pero la tabla ya no: Bob es member, y "u_gone" ya no está.
    for (const caller of [
      { userId: bob.userId, companyId: 'acme', role: 'admin' as const },
      { userId: 'u_gone', companyId: 'acme', role: 'admin' as const },
    ]) {
      for (const action of [
        () => getTeam(caller, deps),
        () => invite(caller, { email: 'eva@acme.com', role: 'admin' }, deps),
        () => cancelInvite(caller, 'eva@acme.com', deps),
        () => removeMember(caller, ana.userId, deps),
      ]) {
        await expect(action(), caller.userId).rejects.toMatchObject({
          status: 403,
          code: 'forbidden',
        });
      }
    }
    expect(deps.state.emails.has('eva@acme.com')).toBe(false);
    expect(deps.state.users.has(`acme#${ana.userId}`)).toBe(true);
  });

  it('quitar comprueba en la misma escritura que quien quita sigue siendo admin', async () => {
    const deps = acme();
    // Otra admin le quitó a Ana justo después de que se comprobara: la transacción lo ve.
    deps.removeUser = async () => 'not-admin';
    await expect(removeMember(admin, bob.userId, deps)).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    });
  });

  it('nadie se quita a sí mismo: 409 cannot-remove-yourself', async () => {
    await expect(removeMember(admin, admin.userId, acme())).rejects.toMatchObject({
      status: 409,
      code: 'cannot-remove-yourself',
    });
  });

  it('quitar a alguien de otra empresa, o que no existe: 404 user-not-found', async () => {
    const deps = acme();
    const otherAdmin: Principal = { userId: 'u_9', companyId: 'globex', role: 'admin' };
    deps.state.users.set('globex#u_9', {
      companyId: 'globex',
      userId: 'u_9',
      email: 'gus@globex.com',
      name: 'Gus',
      role: 'admin',
    });
    deps.state.companies.set('globex', 'Globex');
    await expect(removeMember(otherAdmin, bob.userId, deps)).rejects.toMatchObject({
      status: 404,
      code: 'user-not-found',
    });
    expect(deps.state.users.has(`acme#${bob.userId}`)).toBe(true);
    await expect(removeMember(admin, 'u_nadie', deps)).rejects.toMatchObject({
      status: 404,
      code: 'user-not-found',
    });
  });
});
