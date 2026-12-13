import { hashToken } from './hash';
import type { Deps, IssuedSession, RefreshRecord, UserRecord } from './types';

/** El refresh token dura 7 días desde la última vez que se usó. */
export const REFRESH_TTL_SECONDS = 604_800;

/** La ficha de un refresh token nuevo para este usuario. */
export function newRefreshRecord(user: UserRecord, deps: Deps): RefreshRecord {
  return {
    companyId: user.companyId,
    userId: user.userId,
    expiresAt: deps.nowSeconds() + REFRESH_TTL_SECONDS,
  };
}

/** El JWT de acceso, con el rol que el usuario tiene ahora en la tabla. */
export function signAccessTokenFor(user: UserRecord, deps: Deps): Promise<string> {
  return deps.signAccessToken({ userId: user.userId, companyId: user.companyId, role: user.role });
}

/** Abre una sesión: guarda la huella de un refresh token nuevo y firma el JWT. */
export async function issueSession(user: UserRecord, deps: Deps): Promise<IssuedSession> {
  const refreshToken = deps.newToken();
  await deps.saveRefresh(hashToken(refreshToken), newRefreshRecord(user, deps));
  return { accessToken: await signAccessTokenFor(user, deps), refreshToken };
}
