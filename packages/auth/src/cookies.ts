/** La cookie con el JWT de acceso, que viaja en todas las peticiones. */
export const SESSION_COOKIE = 'session';
/** La cookie con el refresh token, que solo viaja a /auth/refresh. */
export const REFRESH_COOKIE = 'refresh';

/** Lee una cookie de la cabecera `Cookie` ("a=1; session=abc"). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}
