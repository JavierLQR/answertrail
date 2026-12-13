import { describe, expect, it } from 'vitest';

import { fakeDepsWithAna } from './fake-deps';
import { logout } from './logout';

const HASH_T0 = '512f26ada3c3d634ac3c6b12b7b33cb50bb0963c3f6d9924241619c84ec78ff2';

describe('logout', () => {
  it('borra el refresh que llega', async () => {
    const deps = fakeDepsWithAna();
    deps.state.refresh.set(HASH_T0, { companyId: 'acme', userId: 'u_1', expiresAt: 2_000_000 });
    await logout('t0', deps);
    expect(deps.state.refresh.has(HASH_T0)).toBe(false);
  });

  it('sin cookie no falla', async () => {
    await expect(logout(undefined, fakeDepsWithAna())).resolves.toBeUndefined();
  });
});
