import type { z } from 'zod';

/**
 * Lee y valida la configuración de una Lambda al arrancar. Si falta algo, falla en el acto y
 * nombra todas las variables con problemas, en vez de romper a mitad de una petición.
 */
export function loadConfig<S extends z.ZodType>(
  schema: S,
  env: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Configuración inválida: ${names.join(', ')}`);
  }
  return result.data;
}
