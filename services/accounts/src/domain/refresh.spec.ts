import { describe, expect, it } from 'vitest';

import { ana, fakeDepsWithAna } from './fake-deps';
import { refreshSession } from './refresh';
import type { Deps } from './types';

// Huellas sha256 calculadas a mano.
const HASH_T0 = '512f26ada3c3d634ac3c6b12b7b33cb50bb0963c3f6d9924241619c84ec78ff2';
const HASH_T1 = '628b49d96dcde97a430dd4f597705899e09a968f793491e4b704cae33a40dc02';

/** Ana con un refresh vivo, el token "t0", que caduca en 2.000.000. */
function withLiveRefresh(overrides: Partial<Deps> = {}, expiresAt = 2_000_000) {
  const deps = fakeDepsWithAna(overrides);
  deps.state.refresh.set(HASH_T0, { companyId: 'acme', userId: 'u_1', expiresAt });
  return deps;
}

describe('refreshSession', () => {
  it('rota: guarda el nuevo, borra el viejo y firma con el rol actual', async () => {
    const deps = withLiveRefresh();
    deps.state.users.set('acme#u_1', { ...ana, role: 'member' }); // le cambiaron el rol
    await expect(refreshSession('t0', deps)).resolves.toEqual({
      accessToken: 'signed:u_1:acme:member',
      refreshToken: 't1',
    });
    expect(deps.state.refresh.has(HASH_T0)).toBe(false);
    expect(deps.state.refresh.get(HASH_T1)).toEqual({
      companyId: 'acme',
      userId: 'u_1',
      expiresAt: 1_604_800,
    });
  });

  it('sin cookie: 401 no-refresh', async () => {
    await expect(refreshSession(undefined, withLiveRefresh())).rejects.toMatchObject({
      status: 401,
      code: 'no-refresh',
    });
  });

  it('token desconocido: 401 invalid-refresh', async () => {
    await expect(refreshSession('otro', withLiveRefresh())).rejects.toMatchObject({
      status: 401,
      code: 'invalid-refresh',
    });
  });

  it('token caducado (expiresAt <= now): 401 invalid-refresh', async () => {
    await expect(refreshSession('t0', withLiveRefresh({}, 1_000_000))).rejects.toMatchObject({
      status: 401,
      code: 'invalid-refresh',
    });
  });

  it('usuario eliminado: 401 user-removed y borra el refresh', async () => {
    const deps = withLiveRefresh();
    deps.state.users.delete('acme#u_1');
    await expect(refreshSession('t0', deps)).rejects.toMatchObject({
      status: 401,
      code: 'user-removed',
    });
    expect(deps.state.refresh.has(HASH_T0)).toBe(false);
  });

  it('si la rotación pierde la carrera (rotateRefresh false): 401 invalid-refresh', async () => {
    const deps = withLiveRefresh({ rotateRefresh: async () => false });
    await expect(refreshSession('t0', deps)).rejects.toMatchObject({
      status: 401,
      code: 'invalid-refresh',
    });
  });
});
