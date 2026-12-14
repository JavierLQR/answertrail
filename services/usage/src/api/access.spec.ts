import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { UsageController } from './usage.controller';

describe('quién pasa por cada ruta de usage', () => {
  it('cualquier persona de la empresa; una llave (system), no', async () => {
    expect(await routesFor('member', UsageController)).toEqual(['usage']);
    expect(await routesFor('admin', UsageController)).toEqual(['usage']);
    expect(await routesFor('system', UsageController)).toEqual([]);
  });
});
