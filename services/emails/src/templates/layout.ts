// El marco común de los correos: un HTML sencillo, con estilos en línea (los clientes de correo
// ignoran las hojas de estilo). Recibe trozos ya escapados.
import { escapeHtml } from './escape';

/** "16 de diciembre de 2026" (en UTC). */
export const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es', { dateStyle: 'long', timeZone: 'UTC' });

/** "16 de diciembre de 2026 a las 10:00 (UTC)": con la zona, una hora sola engaña en otro huso. */
export const longDateTime = (iso: string) =>
  `${new Date(iso).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} (UTC)`;

/** Lo que devuelve cada plantilla. Los opcionales no llegan a quien se dio de baja. */
export type Email = { subject: string; html: string; optional: boolean };

/** Un botón-enlace, con la URL escapada para el atributo. */
export const button = (url: string, label: string) =>
  `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#111827;color:#ffffff;border-radius:6px;text-decoration:none">${escapeHtml(label)}</a>`;

export function layout(body: string, footer = ''): string {
  return [
    '<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f9fafb">',
    '<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border-radius:8px;',
    'font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111827">',
    body,
    '</div>',
    footer &&
      `<p style="max-width:560px;margin:12px auto 0;font-family:system-ui,sans-serif;font-size:12px;color:#6b7280">${footer}</p>`,
    '</body></html>',
  ].join('');
}
