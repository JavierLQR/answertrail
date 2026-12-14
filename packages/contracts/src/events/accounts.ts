// Los eventos de accounts (desde la fase 2): el equipo de cada empresa. Los escucha emails, que
// guarda su propia copia de los contactos y manda las invitaciones sin preguntar a nadie.
import { z } from 'zod';

import { MemberRole } from '../http/auth';
import { ApiKeyId } from '../http/keys';

/**
 * Una invitación nueva. Lleva el nombre de quien invita y el de la empresa para el correo ("Ana te
 * invitó a Acme"): emails nunca llama a accounts.
 */
export const UserInvited = z.object({
  email: z.email(),
  role: MemberRole,
  expiresAt: z.iso.datetime(),
  inviterName: z.string(),
  companyName: z.string(),
});

/** Alguien entró en la empresa: el primer admin, o una invitación aceptada. */
export const UserJoined = z.object({
  userId: z.string(),
  email: z.email(),
  name: z.string(),
  role: MemberRole,
});

/** Alguien salió de la empresa. */
export const UserRemoved = z.object({ userId: z.string(), email: z.email() });

// Fase 4 (el historial): lo que hace un admin y antes no dejaba rastro.

/** Un admin canceló una invitación (aceptarla o que caduque no es esto). */
export const InviteCancelled = z.object({ email: z.email() });

/** Un admin creó una llave de API: su nombre, para reconocerla en el historial. */
export const ApiKeyCreated = z.object({ keyId: ApiKeyId, name: z.string() });

/** Un admin borró una llave de API. */
export const ApiKeyDeleted = z.object({ keyId: ApiKeyId, name: z.string() });
