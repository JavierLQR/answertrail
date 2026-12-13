import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_COOKIE, SESSION_COOKIE } from '@answertrail/auth';

import { REFRESH_TTL_SECONDS } from '../domain/session';
import type { IssuedSession } from '../domain/types';

/**
 * `secure`: añadir Secure (solo con https). `pathPrefix`: dónde ve el navegador la API; con el
 * proxy de `next dev` es "/api", así la cookie del refresh solo viaja a "/api/auth/…".
 */
export type CookieOptions = { secure: boolean; pathPrefix: string };

function cookie(name: string, value: string, path: string, maxAge: number, secure: boolean) {
  const base = `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict`;
  return secure ? `${base}; Secure` : base;
}

// Todo /auth, no solo /auth/refresh: el logout también necesita el refresh para revocarlo. Con una
// Path más estrecha, el navegador no lo mandaría al logout y la sesión seguiría viva en el servidor.
const refreshPath = (options: CookieOptions) => `${options.pathPrefix}/auth`;

/** Las dos cookies de una sesión: el JWT para todas las rutas y el refresh solo para renovarla. */
export function sessionCookies(session: IssuedSession, options: CookieOptions): string[] {
  return [
    cookie(SESSION_COOKIE, session.accessToken, '/', ACCESS_TOKEN_TTL_SECONDS, options.secure),
    cookie(
      REFRESH_COOKIE,
      session.refreshToken,
      refreshPath(options),
      REFRESH_TTL_SECONDS,
      options.secure,
    ),
  ];
}

/** Las mismas cookies, vacías y caducadas: así el navegador las borra. */
export function clearedCookies(options: CookieOptions): string[] {
  return [
    cookie(SESSION_COOKIE, '', '/', 0, options.secure),
    cookie(REFRESH_COOKIE, '', refreshPath(options), 0, options.secure),
  ];
}
