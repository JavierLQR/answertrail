import { describe, expect, it } from 'vitest';

import { MemberRole, MeResponse, Role, TokenResponse } from './auth';

describe('los contratos de auth', () => {
  it('Role: una persona (admin, member) o un sistema con su llave (system)', () => {
    expect(Role.options).toEqual(['admin', 'member', 'system']);
    expect(MemberRole.options).toEqual(['admin', 'member']);
  });

  it('GET /me es siempre de una persona: nunca devuelve system', () => {
    const me = {
      userId: 'u_1',
      email: 'ana@acme.com',
      name: 'Ana',
      companyId: 'acme',
      companyName: 'Acme',
    };
    expect(MeResponse.safeParse({ ...me, role: 'member' }).success).toBe(true);
    expect(MeResponse.safeParse({ ...me, role: 'system' }).success).toBe(false);
  });

  it('TokenResponse: el JWT y cuántos segundos dura', () => {
    expect(TokenResponse.parse({ accessToken: 'eyJ.a.b', expiresIn: 900 })).toEqual({
      accessToken: 'eyJ.a.b',
      expiresIn: 900,
    });
    expect(TokenResponse.safeParse({ accessToken: '', expiresIn: 900 }).success).toBe(false);
  });
});
