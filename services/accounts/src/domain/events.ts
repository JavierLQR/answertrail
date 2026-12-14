// Las reglas del relay de accounts: qué cambio de la tabla publica qué evento. El sobre, la
// validación y la publicación los pone createRelay. Lo escucha emails (fase 2).
import { createHash } from 'node:crypto';
import type { OutgoingEvent } from '@answertrail/contracts';

import type { AccountsChange, UserRecord } from './types';

/** Sin el email en claro: los correlationId salen en los logs de todos los servicios. */
const inviteCorrelation = (invite: { email: string; expiresAt: number }) =>
  `invite:${createHash('sha256').update(invite.email).digest('hex').slice(0, 16)}:${invite.expiresAt}`;

export function accountsEvents(change: AccountsChange): OutgoingEvent[] {
  if (change.kind === 'key') return keyEvents(change);
  if (change.kind === 'invite') {
    // Una invitación cancelada (lleva quién: fase 4) es noticia para el historial; aceptarla o que
    // la borre el TTL, no.
    if (change.eventName === 'REMOVE') {
      const cancelled = change.old;
      if (!cancelled?.cancelledBy) return [];
      return [
        {
          type: 'InviteCancelled',
          companyId: cancelled.companyId,
          actorId: cancelled.cancelledBy,
          correlationId: inviteCorrelation(cancelled),
          data: { email: cancelled.email },
        },
      ];
    }
    // Una invitación nueva, o una caducada que se repite (la misma ficha con otra fecha): correo.
    const { old, new: invite } = change;
    const renewed = change.eventName === 'MODIFY' && old?.expiresAt !== invite?.expiresAt;
    if (!invite || (change.eventName !== 'INSERT' && !renewed)) return [];
    return [
      {
        type: 'UserInvited',
        companyId: invite.companyId,
        actorId: invite.invitedBy,
        correlationId: inviteCorrelation(invite),
        data: {
          email: invite.email,
          role: invite.role,
          expiresAt: new Date(invite.expiresAt * 1000).toISOString(),
          inviterName: invite.invitedByName ?? '',
          companyName: invite.companyName ?? '',
        },
      },
    ];
  }

  // El actor (fase 4): quien entra, y quien quitó a alguien (lo apunta la API antes de borrar).
  const envelope = (user: { companyId: string; userId: string }, actorId: string | null) => ({
    companyId: user.companyId,
    actorId,
    correlationId: `user:${user.userId}`,
  });
  if (change.eventName === 'INSERT' && change.new) {
    const { userId, email, name, role } = change.new;
    const data = { userId, email, name, role };
    return [{ ...envelope(change.new, userId), type: 'UserJoined', data }];
  }
  if (change.eventName === 'REMOVE' && change.old) {
    const { userId, email, removedBy } = change.old;
    const data = { userId, email };
    return [{ ...envelope(change.old, removedBy ?? null), type: 'UserRemoved', data }];
  }
  return [];
}

/** Una llave creada o borrada (fase 4): su id y su nombre, y quién (lo apunta la API). */
function keyEvents(change: Extract<AccountsChange, { kind: 'key' }>): OutgoingEvent[] {
  const key = change.eventName === 'INSERT' ? change.new : change.old;
  if (!key || change.eventName === 'MODIFY') return [];
  const envelope = { companyId: key.companyId, correlationId: `key:${key.keyId}` };
  const data = { keyId: key.keyId, name: key.name };
  return change.eventName === 'INSERT'
    ? [{ ...envelope, type: 'ApiKeyCreated', actorId: key.createdById ?? null, data }]
    : [{ ...envelope, type: 'ApiKeyDeleted', actorId: key.deletedBy ?? null, data }];
}

/**
 * publish-users.sh: cada persona que ya existía, otra vez como UserJoined pero sin autor. No es
 * alguien que entra ahora: emails guarda su contacto y audit solo aprende su nombre (fase 4).
 */
export const knownUserEvents = (user: UserRecord): OutgoingEvent[] =>
  accountsEvents({ kind: 'user', eventName: 'INSERT', new: user }).map((event) => ({
    ...event,
    actorId: null,
  }));
