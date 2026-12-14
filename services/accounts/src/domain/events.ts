// Las reglas del relay de accounts: qué cambio de la tabla publica qué evento. El sobre, la
// validación y la publicación los pone createRelay. Lo escucha emails (fase 2).
import { createHash } from 'node:crypto';
import type { OutgoingEvent } from '@answertrail/contracts';

import type { AccountsChange } from './types';

export function accountsEvents(change: AccountsChange): OutgoingEvent[] {
  if (change.kind === 'invite') {
    // Una invitación nueva, o una caducada que se repite (la misma ficha con otra fecha): correo.
    // Aceptarla, cancelarla o que la borre el TTL no es noticia.
    const { old, new: invite } = change;
    const renewed = change.eventName === 'MODIFY' && old?.expiresAt !== invite?.expiresAt;
    if (!invite || (change.eventName !== 'INSERT' && !renewed)) return [];
    return [
      {
        type: 'UserInvited',
        companyId: invite.companyId,
        actorId: invite.invitedBy,
        // Sin el email en claro: los correlationId salen en los logs de todos los servicios.
        correlationId: `invite:${createHash('sha256').update(invite.email).digest('hex').slice(0, 16)}:${invite.expiresAt}`,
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

  const envelope = (user: { companyId: string; userId: string }) => ({
    companyId: user.companyId,
    actorId: null,
    correlationId: `user:${user.userId}`,
  });
  if (change.eventName === 'INSERT' && change.new) {
    const { userId, email, name, role } = change.new;
    return [{ ...envelope(change.new), type: 'UserJoined', data: { userId, email, name, role } }];
  }
  if (change.eventName === 'REMOVE' && change.old) {
    const { userId, email } = change.old;
    return [{ ...envelope(change.old), type: 'UserRemoved', data: { userId, email } }];
  }
  return [];
}
