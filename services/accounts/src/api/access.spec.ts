import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { KeysController } from './keys.controller';
import { MeController } from './me.controller';
import { TeamController } from './team.controller';

describe('quién pasa por cada ruta de accounts', () => {
  it('equipo y llaves: solo un admin; un member o una llave (system), 403', async () => {
    expect(await routesFor('admin', TeamController)).toEqual([
      'cancelInvite',
      'invite',
      'remove',
      'team',
    ]);
    expect(await routesFor('admin', KeysController)).toEqual(['create', 'list', 'remove']);
    for (const role of ['member', 'system'] as const) {
      expect(await routesFor(role, TeamController), role).toEqual([]);
      expect(await routesFor(role, KeysController), role).toEqual([]);
    }
  });

  it('GET /me es de las personas: una llave (system), 403', async () => {
    expect(await routesFor('member', MeController)).toEqual(['me']);
    expect(await routesFor('system', MeController)).toEqual([]);
  });
});
