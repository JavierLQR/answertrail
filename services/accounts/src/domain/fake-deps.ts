// Solo para tests: unas Deps de mentira con una "tabla" en memoria. El firmador devuelve
// "signed:<userId>:<companyId>:<role>", el reloj marca siempre 1.000.000 y los tokens salen en orden
// (t1, t2…), así los tests pueden comparar con valores fijos.
import { PLANS } from '@answertrail/contracts';

import type {
  Deps,
  EmailRecord,
  InviteRecord,
  KeyRecord,
  RefreshRecord,
  UserRecord,
} from './types';

type FakeState = {
  emails: Map<string, EmailRecord>;
  /** Clave: `${companyId}#${userId}`. */
  users: Map<string, UserRecord>;
  /** Clave: `${companyId}#${email}`. */
  invites: Map<string, InviteRecord>;
  /** Clave: `${companyId}#${keyId}`. */
  keys: Map<string, KeyRecord>;
  /** huella de la llave → de quién es. */
  keyHashes: Map<string, { companyId: string; keyId: string }>;
  /** companyId → nombre de la empresa. */
  companies: Map<string, string>;
  /** hash del refresh token → su ficha. */
  refresh: Map<string, RefreshRecord>;
  /** companyId → su límite de personas (null: sin límite); sin ficha, el de free. */
  seatLimits: Map<string, number | null>;
  /** Quién borró cada ficha (fase 4): `invite#<email>`, `user#<userId>` o `key#<keyId>`. */
  deletedBy: Map<string, string>;
};

function fakeDeps(overrides: Partial<Deps> = {}): Deps & { state: FakeState } {
  const state: FakeState = {
    emails: new Map(),
    users: new Map(),
    invites: new Map(),
    keys: new Map(),
    keyHashes: new Map(),
    companies: new Map(),
    refresh: new Map(),
    seatLimits: new Map(),
    deletedBy: new Map(),
  };
  let tokens = 0;
  let userIds = 100;
  let keyIds = 0;
  const deps: Deps = {
    verifyGoogleToken: async () => {
      throw new Error('verifyGoogleToken no está configurado en este test');
    },
    getEmail: async (email) => state.emails.get(email),
    getUser: async (companyId, userId) => state.users.get(`${companyId}#${userId}`),
    getUserWithCompany: async (companyId, userId) => {
      const user = state.users.get(`${companyId}#${userId}`);
      const companyName = state.companies.get(companyId);
      return user && companyName ? { user, companyName } : undefined;
    },
    getSeatLimit: async (companyId) =>
      state.seatLimits.has(companyId)
        ? (state.seatLimits.get(companyId) ?? null)
        : PLANS.free.seats,
    listTeam: async (companyId) => ({
      users: [...state.users.values()].filter((user) => user.companyId === companyId),
      invites: [...state.invites.values()].filter((invite) => invite.companyId === companyId),
    }),
    createInvite: async (invite, now) => {
      const taken = state.emails.get(invite.email);
      if (taken && (taken.kind === 'user' || taken.expiresAt >= now)) return false;
      state.invites.set(`${invite.companyId}#${invite.email}`, invite);
      const { companyId, role, expiresAt } = invite;
      state.emails.set(invite.email, { kind: 'invite', companyId, role, expiresAt });
      return true;
    },
    acceptInvite: async ({ companyId, email, role, expiresAt }, name) => {
      const record = state.emails.get(email);
      const key = `${companyId}#${email}`;
      // Como la transacción: la invitación tiene que seguir siendo la que se leyó.
      const same =
        record?.kind === 'invite' &&
        record.companyId === companyId &&
        record.role === role &&
        record.expiresAt === expiresAt;
      if (!state.invites.has(key) || !same) return undefined;
      const user: UserRecord = { companyId, userId: `u_${++userIds}`, email, name, role };
      state.invites.delete(key);
      state.users.set(`${companyId}#${user.userId}`, user);
      state.emails.set(email, { kind: 'user', companyId, userId: user.userId });
      return user;
    },
    deleteInvite: async (companyId, email, cancelledBy) => {
      const record = state.emails.get(email);
      if (record?.kind === 'invite' && record.companyId === companyId) state.emails.delete(email);
      const deleted = state.invites.delete(`${companyId}#${email}`);
      if (deleted) state.deletedBy.set(`invite#${email}`, cancelledBy);
      return deleted;
    },
    removeUser: async (companyId, userId, removedBy) => {
      const user = state.users.get(`${companyId}#${userId}`);
      if (!user) return 'not-found';
      if (state.users.get(`${companyId}#${removedBy}`)?.role !== 'admin') return 'not-admin';
      state.users.delete(`${companyId}#${userId}`);
      state.emails.delete(user.email);
      state.deletedBy.set(`user#${userId}`, removedBy);
      return 'removed';
    },
    listKeys: async (companyId) =>
      [...state.keys.values()].filter((key) => key.companyId === companyId),
    createKey: async (key) => {
      const record = { ...key, keyId: `k_${++keyIds}` };
      state.keys.set(`${key.companyId}#${record.keyId}`, record);
      state.keyHashes.set(key.hash, { companyId: key.companyId, keyId: record.keyId });
      return record;
    },
    deleteKey: async (companyId, keyId, deletedBy) => {
      const key = state.keys.get(`${companyId}#${keyId}`);
      if (!key) return false;
      state.keys.delete(`${companyId}#${keyId}`);
      state.keyHashes.delete(key.hash);
      state.deletedBy.set(`key#${keyId}`, deletedBy);
      return true;
    },
    findKey: async (hash) => state.keyHashes.get(hash),
    saveRefresh: async (hash, record) => {
      state.refresh.set(hash, record);
    },
    getRefresh: async (hash) => state.refresh.get(hash),
    rotateRefresh: async (oldHash, newHash, record) => {
      if (!state.refresh.delete(oldHash)) return false;
      state.refresh.set(newHash, record);
      return true;
    },
    deleteRefresh: async (hash) => {
      state.refresh.delete(hash);
    },
    signAccessToken: async ({ userId, companyId, role }) => `signed:${userId}:${companyId}:${role}`,
    nowSeconds: () => 1_000_000,
    newToken: () => `t${++tokens}`,
    ...overrides,
  };
  return { ...deps, state };
}

/** Ana, admin de Acme, ya dada de alta. */
export const ana: UserRecord = {
  companyId: 'acme',
  userId: 'u_1',
  email: 'ana@acme.com',
  name: 'Ana',
  role: 'admin',
};

/** Unas Deps con Ana y su empresa ya guardadas. */
export function fakeDepsWithAna(overrides: Partial<Deps> = {}) {
  const deps = fakeDeps(overrides);
  deps.state.emails.set(ana.email, { kind: 'user', companyId: ana.companyId, userId: ana.userId });
  deps.state.users.set(`${ana.companyId}#${ana.userId}`, ana);
  deps.state.companies.set(ana.companyId, 'Acme');
  return deps;
}
