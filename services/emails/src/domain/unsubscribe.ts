// La baja de los correos opcionales, sin sesión: el enlace del correo lleva un token firmado con
// un secreto que solo tiene emails (HMAC-SHA256). Sin el secreto nadie fabrica el de otra persona.
// GET enseña un botón y POST da de baja: un antivirus que abre los enlaces de un correo no da de
// baja a nadie, y el POST de un clic de los clientes de correo (RFC 8058) sí.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { layout } from '../templates/layout';

export interface UnsubscribeDeps {
  secret(): Promise<string>;
  /** false si la persona ya no es contacto (salió de la empresa). */
  unsubscribe(companyId: string, userId: string, at: string): Promise<boolean>;
  now(): Date;
}

/** Una página de la baja; `error` si no se pudo atender (para el log, nunca para la persona). */
type Page = { status: number; html: string; error?: unknown };

const SHAPE = /^[\w-]+\.[\w-]+$/;

const mac = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

/** El token de baja de una persona: base64url(["companyId","userId"]) + "." + su firma. */
export function signUnsubscribe(companyId: string, userId: string, secret: string): string {
  const payload = Buffer.from(JSON.stringify([companyId, userId])).toString('base64url');
  return `${payload}.${mac(payload, secret)}`;
}

/** De quién es el token, o null si no es nuestro (o lo cambiaron). Compara en tiempo constante. */
export function verifyUnsubscribe(
  token: string,
  secret: string,
): { companyId: string; userId: string } | null {
  if (!SHAPE.test(token)) return null;
  const [payload = '', signature = ''] = token.split('.');
  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const [companyId, userId] = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as unknown[];
    return typeof companyId === 'string' && typeof userId === 'string'
      ? { companyId, userId }
      : null;
  } catch {
    return null;
  }
}

const invalid: Page = {
  status: 400,
  html: layout(
    '<p>Este enlace no es válido. Si querías dejar de recibir avisos, usa el enlace de un correo reciente.</p>',
  ),
};

/** Si el secreto o la tabla fallan, una página que lo dice (no el JSON de un error 500). */
async function safely(run: () => Promise<Page>): Promise<Page> {
  try {
    return await run();
  } catch (error) {
    return {
      status: 503,
      html: layout('<p>No pudimos atenderlo ahora. Inténtalo de nuevo en un rato.</p>'),
      error,
    };
  }
}

/** El dueño del token, sin leer el secreto si ni siquiera tiene forma de token. */
async function owner(token: string, deps: UnsubscribeDeps) {
  return SHAPE.test(token) ? verifyUnsubscribe(token, await deps.secret()) : null;
}

/** GET /emails/unsubscribe: la página con el botón (no cambia nada). */
export function showUnsubscribe(token: string, deps: UnsubscribeDeps): Promise<Page> {
  return safely(async () => {
    if (!(await owner(token, deps))) return invalid;
    return {
      status: 200,
      html: layout(
        [
          '<p>¿Dejar de recibir los avisos de AnswerTrail, como "Tu cuestionario está listo para revisar"?</p>',
          '<p style="color:#6b7280">Las invitaciones y los avisos de tu cuenta te seguirán llegando.</p>',
          '<form method="post"><button type="submit" style="padding:10px 16px">Darme de baja</button></form>',
        ].join(''),
      ),
    };
  });
}

/** POST /emails/unsubscribe: da de baja a la persona del token. */
export function confirmUnsubscribe(token: string, deps: UnsubscribeDeps): Promise<Page> {
  return safely(async () => {
    const found = await owner(token, deps);
    if (!found) return invalid;
    await deps.unsubscribe(found.companyId, found.userId, deps.now().toISOString());
    return { status: 200, html: layout('<p>Listo: ya no te enviaremos estos avisos.</p>') };
  });
}
