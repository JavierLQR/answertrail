import { HttpError } from '@answertrail/lambda';

import { issueSession } from './session';
import type { Deps, IssuedSession } from './types';

/**
 * Entrar con Google: Google confirma quién eres y la tabla dice de qué empresa eres. Si tu email no
 * está en ninguna empresa, Google te deja pasar pero nosotros no.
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
  const record = await deps.getEmail(identity.email.toLowerCase());
  const user = record && (await deps.getUser(record.companyId, record.userId));
  if (!user) {
    throw new HttpError(403, 'not-invited', 'Tu email no tiene acceso a ninguna empresa');
  }
  return issueSession(user, deps);
}
