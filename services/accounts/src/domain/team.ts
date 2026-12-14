// El equipo de una empresa (solo admin): ver quién está, invitar, cancelar invitaciones y quitar a
// alguien. Aceptar una invitación es entrar con Google (login.ts).
import type { Principal } from '@answertrail/auth';
import type { InviteBody, TeamInvite, TeamView } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { currentAdmin } from './admin';
import type { Deps, InviteRecord } from './types';

/** Una invitación caduca a los 7 días. */
const INVITE_TTL_SECONDS = 604_800;

const toView = ({ email, role, invitedBy, expiresAt }: InviteRecord): TeamInvite => ({
  email,
  role,
  invitedBy,
  expiresAt: new Date(expiresAt * 1000).toISOString(),
});

/** GET /team: las personas y las invitaciones (también las caducadas que el TTL aún no borró). */
export async function getTeam(principal: Principal, deps: Deps): Promise<TeamView> {
  await currentAdmin(principal, deps);
  const { users, invites } = await deps.listTeam(principal.companyId);
  return {
    users: users.map(({ userId, email, name, role }) => ({ userId, email, name, role })),
    invites: invites.map(toView),
  };
}

/** POST /team/invites: el email queda reservado para esta empresa hasta que caduque. */
export async function invite(
  principal: Principal,
  body: InviteBody,
  deps: Deps,
): Promise<TeamInvite> {
  const { user: admin, companyName } = await currentAdmin(principal, deps);
  const now = deps.nowSeconds();
  // Los nombres viajan en UserInvited, para el correo ("Ana te invitó a Acme").
  const record: InviteRecord = {
    companyId: principal.companyId,
    email: body.email,
    role: body.role,
    invitedBy: principal.userId,
    expiresAt: now + INVITE_TTL_SECONDS,
    invitedByName: admin.name,
    companyName,
  };
  if (!(await deps.createInvite(record, now))) {
    throw new HttpError(409, 'email-taken', 'Ese email ya tiene cuenta o una invitación pendiente');
  }
  return toView(record);
}

/** DELETE /team/invites/{email}. */
export async function cancelInvite(principal: Principal, email: string, deps: Deps): Promise<void> {
  await currentAdmin(principal, deps);
  if (!(await deps.deleteInvite(principal.companyId, email.toLowerCase()))) {
    throw new HttpError(404, 'invite-not-found', 'No hay una invitación para ese email');
  }
}

/**
 * DELETE /team/users/{userId}. Su JWT sigue valiendo hasta que caduque (15 minutos como mucho): el
 * refresco ya no lo renueva, porque comprueba que el USER# exista.
 */
export async function removeMember(
  principal: Principal,
  userId: string,
  deps: Deps,
): Promise<void> {
  await currentAdmin(principal, deps);
  if (userId === principal.userId) {
    throw new HttpError(409, 'cannot-remove-yourself', 'No puedes quitarte a ti mismo del equipo');
  }
  const outcome = await deps.removeUser(principal.companyId, userId, principal.userId);
  if (outcome === 'not-found') {
    throw new HttpError(404, 'user-not-found', 'No hay nadie con ese id en tu empresa');
  }
  if (outcome === 'not-admin') {
    throw new HttpError(403, 'forbidden', 'Solo un admin puede hacer esto');
  }
}
