import { ApiError } from './api';

/**
 * El texto para la persona de un error: el de su código de la API en `texts`; si no pasó la
 * validación del navegador, el de `invalid-body`; si no, `fallback` (un fallo de red trae un texto
 * del navegador, en inglés, que no le sirve a nadie).
 */
export function errorText(error: Error, texts: Record<string, string>, fallback: string): string {
  const code =
    error instanceof ApiError ? error.code : error.name === 'ZodError' ? 'invalid-body' : '';
  return texts[code] ?? fallback;
}
