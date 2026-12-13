import { hashToken } from './hash';
import type { Deps } from './types';

/** Cerrar sesión: el refresh token deja de servir. El JWT caduca solo en menos de 15 minutos. */
export async function logout(refreshToken: string | undefined, deps: Deps): Promise<void> {
  if (refreshToken) await deps.deleteRefresh(hashToken(refreshToken));
}
