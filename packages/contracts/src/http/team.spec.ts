import { describe, expect, it } from 'vitest';

import { InviteBody, TeamView } from './team';

describe('los contratos del equipo', () => {
  it('InviteBody: el email sin espacios y en minúsculas, con un rol de persona', () => {
    expect(InviteBody.parse({ email: '  Bob@Acme.COM ', role: 'member' })).toEqual({
      email: 'bob@acme.com',
      role: 'member',
    });
    expect(InviteBody.parse({ email: 'eva@acme.com', role: 'admin' }).role).toBe('admin');
  });

  it('InviteBody rechaza lo que no es un email, uno de más de 254 y el rol system', () => {
    expect(InviteBody.safeParse({ email: 'bob', role: 'member' }).success).toBe(false);
    const long = `${'a'.repeat(246)}@acme.com`; // 255
    expect(InviteBody.safeParse({ email: long, role: 'member' }).success).toBe(false);
    expect(InviteBody.safeParse({ email: 'bob@acme.com', role: 'system' }).success).toBe(false);
  });

  it('TeamView: las personas y las invitaciones pendientes', () => {
    const team = {
      users: [{ userId: 'u_1', email: 'ana@acme.com', name: 'Ana', role: 'admin' }],
      invites: [
        {
          email: 'bob@acme.com',
          role: 'member',
          invitedBy: 'u_1',
          expiresAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    };
    expect(TeamView.parse(team)).toEqual(team);
  });
});
