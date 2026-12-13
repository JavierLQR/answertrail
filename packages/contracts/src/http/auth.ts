// Contratos de la API de autenticación: los usan la API (para validar) y la web (para enviar y
// leer). Se escriben una sola vez, aquí.
import { z } from 'zod';

export const Role = z.enum(['admin', 'member']);
export type Role = z.infer<typeof Role>;

/** Lo que manda la web a POST /auth/google: el ID token que le dio Google. */
export const GoogleLoginBody = z.object({ idToken: z.string().min(1) });
export type GoogleLoginBody = z.infer<typeof GoogleLoginBody>;

/** Lo que devuelve GET /me: quién eres y de qué empresa. */
export const MeResponse = z.object({
  userId: z.string(),
  email: z.email(),
  name: z.string(),
  role: Role,
  companyId: z.string(),
  companyName: z.string(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** El cuerpo de cualquier error de la API: un código estable para el programa y un texto. */
export const ErrorResponse = z.object({ code: z.string(), message: z.string() });
export type ErrorResponse = z.infer<typeof ErrorResponse>;
