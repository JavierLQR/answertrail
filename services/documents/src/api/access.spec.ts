import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { DocumentsController } from './documents.controller';

describe('quién pasa por cada ruta de documents', () => {
  it('las personas por todas; una llave (system), por ninguna', async () => {
    const all = await routesFor('member', DocumentsController);
    expect(all.length).toBe(4);
    expect(await routesFor('admin', DocumentsController)).toEqual(all);
    expect(await routesFor('system', DocumentsController)).toEqual([]);
  });
});
