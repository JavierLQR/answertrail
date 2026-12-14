import { HttpError } from '@answertrail/lambda';

import { issueSession } from './session';
import type { Deps, IssuedSession, UserRecord } from './types';

/**
 * Entrar con Google: Google confirma quién eres y la tabla dice de qué empresa eres. Si tu email no
 * está en ninguna empresa, Google te deja pasar pero nosotros no. Si tenías una invitación
 * vigente, entrar la acepta.
 */
export async function loginWithGoogle(idToken: string, deps: Deps): Promise<IssuedSession> {
  const identity = await deps.verifyGoogleToken(idToken);
  if (!identity.emailVerified) {
    throw new HttpError(
      403,
      'email-not-verified',
      'Tu cuenta de Google no tiene el email verificado',
    );
  }
  // Los emails se guardan y se buscan en minúsculas: Ana@Acme.com y ana@acme.com son la misma.
  const email = identity.email.toLowerCase();
  // Si la aceptación no se pudo (otra pestaña aceptó antes, o el admin cambió la invitación entre
  // leerla y aceptarla), se vuelve a leer una vez: ya es un usuario, o es la invitación nueva.
  let user: UserRecord | undefined;
  for (let attempt = 0; attempt < 2 && !user; attempt += 1) {
    user = (await findUser(email, deps)) ?? (await acceptInvitation(email, identity.name, deps));
  }
  if (!user) {
    throw new HttpError(403, 'not-invited', 'Tu email no tiene acceso a ninguna empresa');
  }
  return issueSession(user, deps);
}

async function findUser(email: string, deps: Deps): Promise<UserRecord | undefined> {
  const record = await deps.getEmail(email);
  return record?.kind === 'user' ? deps.getUser(record.companyId, record.userId) : undefined;
}

/** Acepta la invitación de este email, si la hay. La fecha se mira aquí: el TTL tarda en borrar. */
async function acceptInvitation(
  email: string,
  name: string,
  deps: Deps,
): Promise<UserRecord | undefined> {
  const record = await deps.getEmail(email);
  if (record?.kind !== 'invite') return undefined;
  if (record.expiresAt <= deps.nowSeconds()) {
    throw new HttpError(403, 'invite-expired', 'Tu invitación ha caducado: pide otra a tu admin');
  }
  const { companyId, role, expiresAt } = record;
  return deps.acceptInvite({ companyId, email, role, expiresAt }, name);
}
