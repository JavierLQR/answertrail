import { HttpError } from '@answertrail/lambda';

import { readCookie, SESSION_COOKIE } from './cookies';
import type { Principal, Verify } from './tokens';

/** Cabeceras ya en minúsculas, como las da Express. */
type Headers = Record<string, string | undefined>;

/**
 * El token de la petición: la cookie `session` (la web) o, si no hay, `Authorization: Bearer`
 * (los sistemas, que no usan cookies).
 */
export function extractToken(headers: Headers): string | undefined {
  const fromCookie = readCookie(headers.cookie, SESSION_COOKIE);
  if (fromCookie) return fromCookie;
  const authorization = headers.authorization;
  if (!authorization?.startsWith('Bearer ')) return undefined;
  return authorization.slice('Bearer '.length) || undefined;
}

/**
 * Quién hace la petición. Sin token responde 401 sin cargar el verificador: así una petición sin
 * sesión no obliga a leer la clave de SSM.
 */
export async function authenticate(
  headers: Headers,
  getVerify: () => Promise<Verify>,
): Promise<Principal> {
  const token = extractToken(headers);
  if (!token) throw new HttpError(401, 'unauthorized', 'Falta la sesión');
  const verify = await getVerify();
  return verify(token);
}
