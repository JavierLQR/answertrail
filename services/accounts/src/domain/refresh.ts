import { HttpError } from '@answertrail/lambda';

import { hashToken } from './hash';
import { newRefreshRecord, signAccessTokenFor } from './session';
import type { Deps, IssuedSession } from './types';

const expired = () => new HttpError(401, 'invalid-refresh', 'La sesión ha caducado');

/**
 * Renueva la sesión con el refresh token. Cada refresh token sirve una sola vez: se cambia por uno
 * nuevo en el mismo paso. Si alguien lo usa dos veces (robado, o dos pestañas a la vez), la segunda
 * vez falla. Y como se comprueba que el usuario sigue en la empresa, quitar a alguien o cambiarle
 * el rol surte efecto en el siguiente refresco: 15 minutos como mucho.
 */
export async function refreshSession(
  refreshToken: string | undefined,
  deps: Deps,
): Promise<IssuedSession> {
  if (!refreshToken) throw new HttpError(401, 'no-refresh', 'Falta la sesión');

  const oldHash = hashToken(refreshToken);
  const record = await deps.getRefresh(oldHash);
  if (!record || record.expiresAt <= deps.nowSeconds()) throw expired();

  const user = await deps.getUser(record.companyId, record.userId);
  if (!user) {
    await deps.deleteRefresh(oldHash);
    throw new HttpError(401, 'user-removed', 'Ya no tienes acceso a esta empresa');
  }

  const newToken = deps.newToken();
  const rotated = await deps.rotateRefresh(
    oldHash,
    hashToken(newToken),
    newRefreshRecord(user, deps),
  );
  if (!rotated) throw expired(); // otra petición lo usó antes

  return { accessToken: await signAccessTokenFor(user, deps), refreshToken: newToken };
}
