import { describe, expect, it } from 'vitest';

import { clearedCookies, sessionCookies } from './cookies';

const options = { secure: false, pathPrefix: '/api' };
const session = { accessToken: 'A', refreshToken: 'R' };

describe('cookies de sesión', () => {
  it('at_session va a todas las rutas y at_refresh solo a /auth (refresh, logout, login)', () => {
    expect(sessionCookies(session, options)).toEqual([
      'at_session=A; Path=/; Max-Age=900; HttpOnly; SameSite=Strict',
      'at_refresh=R; Path=/api/auth; Max-Age=604800; HttpOnly; SameSite=Strict',
    ]);
  });

  it('con secure añade "; Secure" a las dos', () => {
    expect(sessionCookies(session, { ...options, secure: true })).toEqual([
      'at_session=A; Path=/; Max-Age=900; HttpOnly; SameSite=Strict; Secure',
      'at_refresh=R; Path=/api/auth; Max-Age=604800; HttpOnly; SameSite=Strict; Secure',
    ]);
  });

  it('borrarlas las caduca (Max-Age=0) con las mismas rutas', () => {
    expect(clearedCookies(options)).toEqual([
      'at_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
      'at_refresh=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Strict',
    ]);
  });
});
