// Con prefijo "at_": en localhost todas las apps comparten cookies aunque usen otro puerto, y un
// "session" de otra app chocaría con el nuestro.

/** La cookie con el JWT de acceso, que viaja en todas las peticiones. */
export const SESSION_COOKIE = 'at_session';
/** La cookie con el refresh token, que solo viaja a /auth (renovar, cerrar sesión y entrar). */
export const REFRESH_COOKIE = 'at_refresh';

/** Lee una cookie de la cabecera `Cookie` ("a=1; at_session=abc"). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}
