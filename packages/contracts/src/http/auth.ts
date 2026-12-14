// Contratos de la API de autenticación: los usan la API (para validar) y la web (para enviar y
// leer). Se escriben una sola vez, aquí.
import { z } from 'zod';

/** Los roles de una persona del equipo. */
export const MemberRole = z.enum(['admin', 'member']);
export type MemberRole = z.infer<typeof MemberRole>;

/** Quién hace una petición: una persona, o un sistema con su llave de API (`system`). */
export const Role = z.enum([...MemberRole.options, 'system']);
export type Role = z.infer<typeof Role>;

/** Lo que manda la web a POST /auth/google: el ID token que le dio Google. */
export const GoogleLoginBody = z.object({ idToken: z.string().min(1) });
export type GoogleLoginBody = z.infer<typeof GoogleLoginBody>;

/** Lo que devuelve GET /me: quién eres y de qué empresa. */
export const MeResponse = z.object({
  userId: z.string(),
  email: z.email(),
  name: z.string(),
  role: MemberRole,
  companyId: z.string(),
  companyName: z.string(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** Lo que devuelve POST /auth/token: un JWT `system` para `Authorization: Bearer`, sin refresh. */
export const TokenResponse = z.object({
  accessToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});
export type TokenResponse = z.infer<typeof TokenResponse>;

/** El cuerpo de cualquier error de la API: un código estable para el programa y un texto. */
export const ErrorResponse = z.object({ code: z.string(), message: z.string() });
export type ErrorResponse = z.infer<typeof ErrorResponse>;
