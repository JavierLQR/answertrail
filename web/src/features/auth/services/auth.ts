import { GoogleLoginBody, MeResponse } from '@answertrail/contracts';

import { api } from '@/lib/api';

/** Entra con el ID token de Google; la API responde con las cookies de la sesión. */
export function loginWithGoogle(idToken: string): Promise<void> {
  return api('/auth/google', { method: 'POST', body: GoogleLoginBody.parse({ idToken }) });
}

export function getMe(): Promise<MeResponse> {
  return api('/me', { schema: MeResponse });
}

export function logout(): Promise<void> {
  return api('/auth/logout', { method: 'POST' });
}
