import type { Principal } from '@answertrail/auth';
import type { MemberRole } from '@answertrail/contracts';

/** Lo que Google confirma de la persona que entra. */
export type GoogleIdentity = { email: string; emailVerified: boolean; name: string };

/**
 * La ficha de búsqueda por email: la de una persona del equipo, o la de una invitación pendiente
 * (con su rol y cuándo caduca). Así el email es único entre las dos.
 */
export type EmailRecord =
  | { kind: 'user'; companyId: string; userId: string }
  | { kind: 'invite'; companyId: string; role: MemberRole; expiresAt: number };

export type UserRecord = {
  companyId: string;
  userId: string;
  email: string;
  name: string;
  role: MemberRole;
  /** Quién la quita: se apunta justo antes de borrarla, y el relay lo lee (fase 4). */
  removedBy?: string;
};

/** Una invitación sin aceptar. `expiresAt` en segundos epoch: el TTL la borra al caducar. */
export type InviteRecord = {
  companyId: string;
  email: string;
  role: MemberRole;
  invitedBy: string;
  expiresAt: number;
  /** Para el correo de la invitación (las de antes de la fase 2 no los tienen). */
  invitedByName?: string;
  companyName?: string;
  /** Quién la cancela: se apunta justo antes de borrarla (aceptarla o caducar no lo llevan). */
  cancelledBy?: string;
};

/** Un cambio del stream ya leído con el esquema de la tabla: la ficha de antes y la de después. */
type Change<K extends string, R> = {
  kind: K;
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
  old?: R;
  new?: R;
};
export type AccountsChange =
  Change<'user', UserRecord> | Change<'invite', InviteRecord> | Change<'key', KeyRecord>;

/** Una llave de API, sin su secreto: solo su huella (sha256) y su principio para reconocerla. */
export type KeyRecord = {
  companyId: string;
  keyId: string;
  name: string;
  prefix: string;
  hash: string;
  createdAt: string;
  /** El nombre de quien la creó, para reconocerla (null en las de antes de guardarlo). */
  createdBy: string | null;
  /** Quién la creó y quién la borra (su userId), para el historial (fase 4). */
  createdById?: string;
  deletedBy?: string;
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
  /** El límite de personas de su plan (null: sin límite); sin PlanChanged aún, el de free. */
  getSeatLimit(companyId: string): Promise<number | null>;
  /** Las personas y las invitaciones de la empresa (A2). */
  listTeam(companyId: string): Promise<{ users: UserRecord[]; invites: InviteRecord[] }>;
  /**
   * Crea la invitación y su ficha de email a la vez. false si el email ya es de una persona o de
   * una invitación vigente (una caducada se puede repetir).
   */
  createInvite(invite: InviteRecord, nowSeconds: number): Promise<boolean>;
  /**
   * Acepta una invitación: borra INVITE#, crea el USER# y la ficha de email pasa a ser suya, todo
   * a la vez. undefined si la invitación ya no estaba (aceptada en otra pestaña o cancelada).
   */
  acceptInvite(
    invite: { companyId: string; email: string; role: MemberRole; expiresAt: number },
    name: string,
  ): Promise<UserRecord | undefined>;
  /** Cancela una invitación de la empresa, apuntando quién. false si no estaba. */
  deleteInvite(companyId: string, email: string, cancelledBy: string): Promise<boolean>;
  /**
   * Quita a una persona de la empresa (su USER# y su ficha de email), solo si quien quita sigue
   * siendo admin en ese momento: así dos admins que se quitan a la vez no dejan la empresa sin
   * ninguno.
   */
  removeUser(
    companyId: string,
    userId: string,
    removedBy: string,
  ): Promise<'removed' | 'not-found' | 'not-admin'>;
  /** A4: las llaves de la empresa. */
  listKeys(companyId: string): Promise<KeyRecord[]>;
  /** Guarda KEY# y KEYHASH# a la vez, con un keyId nuevo. */
  createKey(key: Omit<KeyRecord, 'keyId'>): Promise<KeyRecord>;
  /**
   * Borra KEY# y KEYHASH# a la vez, apuntando antes quién. false si la llave no es de esa empresa
   * (o no existe).
   */
  deleteKey(companyId: string, keyId: string, deletedBy: string): Promise<boolean>;
  /** A3: ¿de qué empresa y qué llave es esta huella? */
  findKey(hash: string): Promise<{ companyId: string; keyId: string } | undefined>;
  saveRefresh(hash: string, record: RefreshRecord): Promise<void>;
  getRefresh(hash: string): Promise<RefreshRecord | undefined>;
  /** Cambia el viejo por el nuevo de una vez. Devuelve false si el viejo ya no estaba. */
  rotateRefresh(oldHash: string, newHash: string, record: RefreshRecord): Promise<boolean>;
  deleteRefresh(hash: string): Promise<void>;
  signAccessToken(principal: Principal): Promise<string>;
  nowSeconds(): number;
  newToken(): string;
}
