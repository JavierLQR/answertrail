import { createHmac } from 'node:crypto';
import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { createPusher } from '../pusher';
import { authorizeChannel, type RealtimeDeps } from './realtime-auth';

const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'member' };
const pusher = createPusher({ appId: '1', key: 'clave', secret: 'secreto', cluster: 'mt1' });
const withPusher: RealtimeDeps = {
  authorize: async (socketId, channel) => pusher.authorizeChannel(socketId, channel),
};

describe('authorizeChannel', () => {
  it('su canal: la firma de Pusher (clave:HMAC-SHA256 de "socketId:canal" con el secreto)', async () => {
    const auth = await authorizeChannel(
      ana,
      { socketId: '123.456', channelName: 'private-company-acme' },
      withPusher,
    );

    const signature = createHmac('sha256', 'secreto')
      .update('123.456:private-company-acme')
      .digest('hex');
    expect(auth).toEqual({ auth: `clave:${signature}` });
  });

  it('el canal de otra empresa: 403 forbidden-channel, sin firmar nada', async () => {
    let signed = false;
    const deps: RealtimeDeps = {
      authorize: async (socketId, channel) => {
        signed = true;
        return pusher.authorizeChannel(socketId, channel);
      },
    };

    await expect(
      authorizeChannel(ana, { socketId: '123.456', channelName: 'private-company-beta' }, deps),
    ).rejects.toMatchObject({ status: 403, code: 'forbidden-channel' });
    expect(signed).toBe(false);
  });

  it('sin claves de Pusher: 503 realtime-not-configured', async () => {
    await expect(
      authorizeChannel(
        ana,
        { socketId: '123.456', channelName: 'private-company-acme' },
        { authorize: async () => null },
      ),
    ).rejects.toMatchObject({ status: 503, code: 'realtime-not-configured' });
  });
});
