// Solo para tests: unas Deps de mentira con una "tabla" en memoria. El firmador devuelve
// "signed:<userId>:<companyId>:<role>", el reloj marca siempre 1.000.000 y los tokens salen en orden
// (t1, t2…), así los tests pueden comparar con valores fijos.
import type { Deps, EmailRecord, RefreshRecord, UserRecord } from './types';

type FakeState = {
  emails: Map<string, EmailRecord>;
  /** Clave: `${companyId}#${userId}`. */
  users: Map<string, UserRecord>;
  /** companyId → nombre de la empresa. */
  companies: Map<string, string>;
  /** hash del refresh token → su ficha. */
  refresh: Map<string, RefreshRecord>;
};

function fakeDeps(overrides: Partial<Deps> = {}): Deps & { state: FakeState } {
  const state: FakeState = {
    emails: new Map(),
    users: new Map(),
    companies: new Map(),
    refresh: new Map(),
  };
  let tokens = 0;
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
  deps.state.emails.set(ana.email, { companyId: ana.companyId, userId: ana.userId });
  deps.state.users.set(`${ana.companyId}#${ana.userId}`, ana);
  deps.state.companies.set(ana.companyId, 'Acme');
  return deps;
}
