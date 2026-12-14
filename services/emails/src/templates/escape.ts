// Lo que llega de un usuario (su nombre, el de su empresa) nunca entra en el HTML de un correo
// tal cual: se escapa, así un nombre como "<script>…" se lee y no se ejecuta.
const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

/** Un asunto en una sola línea: un salto de línea en un nombre no se cuela en las cabeceras. */
export const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
