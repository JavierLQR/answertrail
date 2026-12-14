import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { AuditController } from './audit.controller';

describe('quién pasa por GET /audit', () => {
  it('solo un admin; un miembro o una llave (system), no', async () => {
    expect(await routesFor('admin', AuditController)).toEqual(['list']);
    expect(await routesFor('member', AuditController)).toEqual([]);
    expect(await routesFor('system', AuditController)).toEqual([]);
  });
});
