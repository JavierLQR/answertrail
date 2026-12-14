import { MAX_DOCUMENT_BYTES } from '@answertrail/contracts';

/** Lo que la web mira antes de pedir el permiso de subida (la API y S3 lo vuelven a mirar). */
export function checkFile(file: { name: string; size: number }): string | null {
  if (!/\.pdf$/i.test(file.name)) return 'Solo se aceptan PDF';
  if (file.name.trim().length > 200) return 'El nombre pasa de 200 caracteres';
  if (file.size === 0) return 'El archivo está vacío';
  if (file.size > MAX_DOCUMENT_BYTES) return 'El PDF pasa de 20 MB';
  return null;
}
