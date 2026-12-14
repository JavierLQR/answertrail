// Contratos del equipo (solo admin): las personas de la empresa y las invitaciones pendientes.
import { z } from 'zod';

import { MemberRole } from './auth';

/** POST /team/invites: el email (sin espacios y en minúsculas, como se guarda) y su rol. */
export const InviteBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  role: MemberRole,
});
export type InviteBody = z.infer<typeof InviteBody>;

export const TeamMember = z.object({
  userId: z.string(),
  email: z.string(),
  name: z.string(),
  role: MemberRole,
});
export type TeamMember = z.infer<typeof TeamMember>;

/** Una invitación sin aceptar: caduca a los 7 días (`expiresAt`). */
export const TeamInvite = z.object({
  email: z.string(),
  role: MemberRole,
  invitedBy: z.string(),
  expiresAt: z.iso.datetime(),
});
export type TeamInvite = z.infer<typeof TeamInvite>;

/** GET /team. */
export const TeamView = z.object({ users: z.array(TeamMember), invites: z.array(TeamInvite) });
export type TeamView = z.infer<typeof TeamView>;
