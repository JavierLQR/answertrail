import { describe, expect, it } from 'vitest';

import { UserInvited, UserJoined, UserRemoved } from './accounts';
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
});
