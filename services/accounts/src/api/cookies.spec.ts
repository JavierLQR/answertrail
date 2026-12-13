import { describe, expect, it } from 'vitest';

import { clearedCookies, sessionCookies } from './cookies';

const options = { secure: false, pathPrefix: '/api' };
const session = { accessToken: 'A', refreshToken: 'R' };

describe('cookies de sesión', () => {
  it('session va a todas las rutas y refresh solo a /auth/refresh', () => {
    expect(sessionCookies(session, options)).toEqual([
      'session=A; Path=/; Max-Age=900; HttpOnly; SameSite=Strict',
      'refresh=R; Path=/api/auth/refresh; Max-Age=604800; HttpOnly; SameSite=Strict',
    ]);
  });

  it('con secure añade "; Secure" a las dos', () => {
    expect(sessionCookies(session, { ...options, secure: true })).toEqual([
      'session=A; Path=/; Max-Age=900; HttpOnly; SameSite=Strict; Secure',
      'refresh=R; Path=/api/auth/refresh; Max-Age=604800; HttpOnly; SameSite=Strict; Secure',
    ]);
  });

  it('borrarlas las caduca (Max-Age=0) con las mismas rutas', () => {
    expect(clearedCookies(options)).toEqual([
      'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
      'refresh=; Path=/api/auth/refresh; Max-Age=0; HttpOnly; SameSite=Strict',
    ]);
  });
});
