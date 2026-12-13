import { MeResponse } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeDepsWithAna } from './fake-deps';
import { getMe } from './me';

const principal = { userId: 'u_1', companyId: 'acme', role: 'admin' } as const;

describe('getMe', () => {
  it('devuelve el perfil con el nombre de la empresa', async () => {
    const me = await getMe(principal, fakeDepsWithAna());
    expect(MeResponse.parse(me)).toEqual({
      userId: 'u_1',
      email: 'ana@acme.com',
      name: 'Ana',
      role: 'admin',
      companyId: 'acme',
      companyName: 'Acme',
    });
  });

  it('usuario eliminado: 401 user-removed', async () => {
    const deps = fakeDepsWithAna();
    deps.state.users.delete('acme#u_1');
    await expect(getMe(principal, deps)).rejects.toMatchObject({
      status: 401,
      code: 'user-removed',
    });
  });
});
