import { HttpError } from '@answertrail/lambda';
import { OAuth2Client } from 'google-auth-library';

import type { GoogleIdentity } from './domain/types';

const invalid = () =>
  new HttpError(401, 'invalid-google-token', 'El inicio de sesión de Google no es válido');

/**
 * Verifica el ID token que Google le dio a la web: firma de Google, que no haya caducado y que sea
 * para nuestra app (audience = nuestro client ID). Devuelve el email en minúsculas.
 */
export function createGoogleVerifier(
  clientId: string,
): (idToken: string) => Promise<GoogleIdentity> {
  const client = new OAuth2Client();
  return async (idToken) => {
    // Un JWT tiene tres partes. Si no, ni se pregunta a Google (que bajaría sus certificados).
    if (idToken.split('.').filter(Boolean).length !== 3) throw invalid();
    let payload;
    try {
      payload = (await client.verifyIdToken({ idToken, audience: clientId })).getPayload();
    } catch {
      throw invalid();
    }
    if (!payload?.email) throw invalid();
    return {
      email: payload.email.toLowerCase(),
      emailVerified: payload.email_verified === true,
      name: payload.name ?? payload.email,
    };
  };
}
