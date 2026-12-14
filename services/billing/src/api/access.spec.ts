import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { BillingController } from './billing.controller';

describe('quién pasa por cada ruta de billing', () => {
  it('solo un admin; un miembro o una llave (system), no (el webhook va aparte, sin sesión)', async () => {
    expect(await routesFor('admin', BillingController)).toEqual([
      'checkout',
      'pack',
      'portal',
      'view',
    ]);
    expect(await routesFor('member', BillingController)).toEqual([]);
    expect(await routesFor('system', BillingController)).toEqual([]);
  });
});
