import { z } from 'zod';

/**
 * Lee un JSON y lo valida con su esquema. Nunca `JSON.parse(...) as X`: si el texto no es lo que
 * dice ser, falla aquí con un mensaje que nombra el problema.
 */
export function parseJson<S extends z.ZodType>(schema: S, text: string): z.infer<S> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('No es JSON válido');
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`No cumple el contrato:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
