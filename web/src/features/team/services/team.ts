// Las llamadas de "Equipo" a la API, validando con los contratos.
import { InviteBody, TeamInvite, TeamView } from '@answertrail/contracts';

import { api } from '@/lib/api';

export const getTeam = (): Promise<TeamView> => api('/team', { schema: TeamView });

export const invite = (body: InviteBody): Promise<TeamInvite> =>
  api('/team/invites', { method: 'POST', body: InviteBody.parse(body), schema: TeamInvite });

export const cancelInvite = (email: string): Promise<void> =>
  api(`/team/invites/${encodeURIComponent(email)}`, { method: 'DELETE' });

export const removeUser = (userId: string): Promise<void> =>
  api(`/team/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });

/** El texto para la persona de cada error de "Equipo". */
export const TEAM_ERRORS: Record<string, string> = {
  'email-taken': 'Ese email ya tiene cuenta o una invitación pendiente.',
  'invite-not-found': 'Esa invitación ya no existe.',
  'user-not-found': 'Esa persona ya no está en el equipo.',
  'cannot-remove-yourself': 'No puedes quitarte a ti mismo del equipo.',
  'seat-limit':
    'Tu plan no admite más personas (contando las invitaciones pendientes): quita a alguien, cancela una invitación o cambia de plan.',
  'invalid-body': 'Escribe un email válido.',
};
