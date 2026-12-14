import { describe, expect, it } from 'vitest';

import {
  ApiKeyCreated,
  ApiKeyDeleted,
  InviteCancelled,
  UserInvited,
  UserJoined,
  UserRemoved,
} from './accounts';
import { Events } from './index';

const invited = {
  email: 'eva@acme.com',
  role: 'member',
  expiresAt: '2026-12-20T10:00:00.000Z',
  inviterName: 'Ana',
  companyName: 'Acme',
};

describe('los eventos de accounts', () => {
  it('están en el registro: se validan al publicar y al recibir', () => {
    expect(Events.UserInvited).toBe(UserInvited);
    expect(Events.UserJoined).toBe(UserJoined);
    expect(Events.UserRemoved).toBe(UserRemoved);
  });

  it('UserInvited: el email, un rol de persona, cuándo caduca y los nombres para el correo', () => {
    expect(UserInvited.parse(invited)).toEqual(invited);
    expect(UserInvited.safeParse({ ...invited, role: 'system' }).success).toBe(false);
    expect(UserInvited.safeParse({ ...invited, email: 'eva' }).success).toBe(false);
    expect(UserInvited.safeParse({ ...invited, expiresAt: 'mañana' }).success).toBe(false);
  });

  it('UserJoined y UserRemoved: quién es y su email', () => {
    const joined = { userId: 'u_1', email: 'eva@acme.com', name: 'Eva', role: 'admin' };
    expect(UserJoined.parse(joined)).toEqual(joined);
    expect(UserJoined.safeParse({ ...joined, role: 'system' }).success).toBe(false);
    expect(UserRemoved.parse({ userId: 'u_1', email: 'eva@acme.com' })).toEqual({
      userId: 'u_1',
      email: 'eva@acme.com',
    });
  });

  it('fase 4: cancelar una invitación y crear o borrar una llave (con su nombre)', () => {
    expect(Events.InviteCancelled).toBe(InviteCancelled);
    expect(Events.ApiKeyCreated).toBe(ApiKeyCreated);
    expect(Events.ApiKeyDeleted).toBe(ApiKeyDeleted);
    expect(InviteCancelled.parse({ email: 'eva@acme.com' })).toEqual({ email: 'eva@acme.com' });
    const key = { keyId: 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW', name: 'ERP' };
    expect(ApiKeyCreated.parse(key)).toEqual(key);
    expect(ApiKeyDeleted.parse(key)).toEqual(key);
    expect(ApiKeyCreated.safeParse({ ...key, keyId: 'x' }).success).toBe(false);
  });
});
