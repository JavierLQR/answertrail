import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { RealtimeController } from './realtime.controller';
import { WebhookController } from './webhook.controller';

describe('quién pasa por cada ruta de notifications', () => {
  it('el webhook: solo un admin; un member o una llave (system), 403', async () => {
    expect(await routesFor('admin', WebhookController)).toEqual([
      'deliveries',
      'get',
      'remove',
      'rotate',
      'save',
    ]);
    expect(await routesFor('member', WebhookController)).toEqual([]);
    expect(await routesFor('system', WebhookController)).toEqual([]);
  });

  it('los avisos en vivo son de las personas: una llave (system), 403', async () => {
    expect(await routesFor('member', RealtimeController)).toEqual(['auth']);
    expect(await routesFor('system', RealtimeController)).toEqual([]);
  });
});
