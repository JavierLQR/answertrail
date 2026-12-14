import { describe, expect, it } from 'vitest';

import { accountsEvents, knownUserEvents } from './events';
import type { InviteRecord, KeyRecord, UserRecord } from './types';

const invite: InviteRecord = {
  companyId: 'acme',
  email: 'eva@acme.com',
  role: 'member',
  invitedBy: 'u_1',
  expiresAt: 1_800_000_000,
  invitedByName: 'Ana',
  companyName: 'Acme',
};
const eva: UserRecord = {
  companyId: 'acme',
  userId: 'u_2',
  email: 'eva@acme.com',
  name: 'Eva',
  role: 'member',
};

describe('las reglas del relay de accounts', () => {
  it('una invitación nueva → UserInvited, con su caducidad en ISO y los nombres para el correo', () => {
    expect(accountsEvents({ kind: 'invite', eventName: 'INSERT', new: invite })).toEqual([
      {
        type: 'UserInvited',
        companyId: 'acme',
        actorId: 'u_1',
        // Sin el email: los correlationId salen en los logs de todos los servicios.
        correlationId: expect.stringMatching(/^invite:[0-9a-f]{16}:1800000000$/),
        data: {
          email: 'eva@acme.com',
          role: 'member',
          expiresAt: new Date(1_800_000_000_000).toISOString(),
          inviterName: 'Ana',
          companyName: 'Acme',
        },
      },
    ]);
  });

  it('el correlationId de una invitación no lleva el email', () => {
    const [event] = accountsEvents({ kind: 'invite', eventName: 'INSERT', new: invite });
    expect(event?.correlationId).not.toContain('eva');
  });

  it('repetir una invitación caducada (la misma ficha con otra fecha) también avisa; lo demás, no', () => {
    const renewed = { ...invite, expiresAt: invite.expiresAt + 604_800 };
    const again = accountsEvents({
      kind: 'invite',
      eventName: 'MODIFY',
      old: invite,
      new: renewed,
    });
    expect(again.map((event) => event.type)).toEqual(['UserInvited']);
    expect(
      accountsEvents({ kind: 'invite', eventName: 'MODIFY', old: invite, new: invite }),
    ).toEqual([]);
    // Aceptada, cancelada o borrada por el TTL: no es noticia.
    expect(accountsEvents({ kind: 'invite', eventName: 'REMOVE', old: invite })).toEqual([]);
  });

  it('alguien entra → UserJoined; sale → UserRemoved; otro cambio, nada', () => {
    expect(accountsEvents({ kind: 'user', eventName: 'INSERT', new: eva })).toEqual([
      {
        type: 'UserJoined',
        companyId: 'acme',
        actorId: 'u_2', // quien entra (fase 4)
        correlationId: 'user:u_2',
        data: { userId: 'u_2', email: 'eva@acme.com', name: 'Eva', role: 'member' },
      },
    ]);
    expect(accountsEvents({ kind: 'user', eventName: 'REMOVE', old: eva })).toEqual([
      {
        type: 'UserRemoved',
        companyId: 'acme',
        actorId: null,
        correlationId: 'user:u_2',
        data: { userId: 'u_2', email: 'eva@acme.com' },
      },
    ]);
    const renamed = { ...eva, name: 'Eva B.' };
    expect(accountsEvents({ kind: 'user', eventName: 'MODIFY', old: eva, new: renamed })).toEqual(
      [],
    );
  });

  it('publish-users: el mismo UserJoined, pero sin autor (no es alguien que entra ahora)', () => {
    expect(knownUserEvents(eva)).toEqual([
      {
        type: 'UserJoined',
        companyId: 'acme',
        actorId: null,
        correlationId: 'user:u_2',
        data: { userId: 'u_2', email: 'eva@acme.com', name: 'Eva', role: 'member' },
      },
    ]);
  });

  it('fase 4: quién quitó a alguien, la ficha borrada lo dice (removedBy)', () => {
    expect(
      accountsEvents({ kind: 'user', eventName: 'REMOVE', old: { ...eva, removedBy: 'u_1' } }),
    ).toMatchObject([{ type: 'UserRemoved', actorId: 'u_1' }]);
  });

  it('fase 4: una invitación cancelada (cancelledBy) → InviteCancelled; aceptada o caducada, nada', () => {
    expect(
      accountsEvents({
        kind: 'invite',
        eventName: 'REMOVE',
        old: { ...invite, cancelledBy: 'u_1' },
      }),
    ).toEqual([
      {
        type: 'InviteCancelled',
        companyId: 'acme',
        actorId: 'u_1',
        correlationId: expect.stringMatching(/^invite:[0-9a-f]{16}:1800000000$/),
        data: { email: 'eva@acme.com' },
      },
    ]);
    expect(accountsEvents({ kind: 'invite', eventName: 'REMOVE', old: invite })).toEqual([]);
    // Apuntar quién cancela (antes de borrar) tampoco es noticia.
    expect(
      accountsEvents({
        kind: 'invite',
        eventName: 'MODIFY',
        old: invite,
        new: { ...invite, cancelledBy: 'u_1' },
      }),
    ).toEqual([]);
  });

  it('fase 4: una llave creada → ApiKeyCreated (actor: quien la creó); borrada → ApiKeyDeleted', () => {
    const key: KeyRecord = {
      companyId: 'acme',
      keyId: 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      name: 'ERP',
      prefix: 'at_abc',
      hash: 'h',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
      createdById: 'u_1',
    };
    const data = { keyId: key.keyId, name: 'ERP' };
    const envelope = { companyId: 'acme', correlationId: `key:${key.keyId}` };
    expect(accountsEvents({ kind: 'key', eventName: 'INSERT', new: key })).toEqual([
      { ...envelope, type: 'ApiKeyCreated', actorId: 'u_1', data },
    ]);
    expect(
      accountsEvents({ kind: 'key', eventName: 'REMOVE', old: { ...key, deletedBy: 'u_3' } }),
    ).toEqual([{ ...envelope, type: 'ApiKeyDeleted', actorId: 'u_3', data }]);
    expect(
      accountsEvents({
        kind: 'key',
        eventName: 'MODIFY',
        old: key,
        new: { ...key, deletedBy: 'u_3' },
      }),
    ).toEqual([]);
  });
});
