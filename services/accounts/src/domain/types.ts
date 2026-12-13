import type { Principal } from '@answertrail/auth';
import type { Role } from '@answertrail/contracts';

/** Lo que Google confirma de la persona que entra. */
export type GoogleIdentity = { email: string; emailVerified: boolean; name: string };

/** La ficha de búsqueda por email: a qué empresa y a qué usuario pertenece. */
export type EmailRecord = { companyId: string; userId: string };

export type UserRecord = {
  companyId: string;
  userId: string;
  email: string;
  name: string;
  role: Role;
};

/** Un refresh token vivo. `expiresAt` va en segundos epoch, que es lo que entiende el TTL. */
export type RefreshRecord = { companyId: string; userId: string; expiresAt: number };

/** Lo que se entrega al entrar o al refrescar; la API lo convierte en cookies. */
export type IssuedSession = { accessToken: string; refreshToken: string };

/**
 * Todo lo que la lógica necesita de fuera (Google, la tabla, la clave, el reloj). Se pasa como
 * parámetro: la lógica no sabe nada de AWS ni de Nest, y en los tests se usa fakeDeps().
 */
export interface Deps {
  verifyGoogleToken(idToken: string): Promise<GoogleIdentity>;
  getEmail(email: string): Promise<EmailRecord | undefined>;
  getUser(companyId: string, userId: string): Promise<UserRecord | undefined>;
  getUserWithCompany(
    companyId: string,
    userId: string,
  ): Promise<{ user: UserRecord; companyName: string } | undefined>;
  saveRefresh(hash: string, record: RefreshRecord): Promise<void>;
  getRefresh(hash: string): Promise<RefreshRecord | undefined>;
  /** Cambia el viejo por el nuevo de una vez. Devuelve false si el viejo ya no estaba. */
  rotateRefresh(oldHash: string, newHash: string, record: RefreshRecord): Promise<boolean>;
  deleteRefresh(hash: string): Promise<void>;
  signAccessToken(principal: Principal): Promise<string>;
  nowSeconds(): number;
  newToken(): string;
}
