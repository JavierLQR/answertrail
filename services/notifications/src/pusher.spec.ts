import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cachedFor, createLiveSender, createPusher, readPusherKeys } from './pusher';

const message = {
  kind: 'document',
  documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  status: 'READY',
} as const;
const channel = 'private-company-acme';

/** Un Pusher de mentira: responde, por orden, con estos códigos (o no responde: null). */
async function fakePusher(...statuses: (number | null)[]) {
  const requests: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      requests.push({
        method: request.method ?? '',
        path: (request.url ?? '').split('?')[0]!,
        body: JSON.parse(body || '{}'),
      });
      const status = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
      if (status !== null)
        response.writeHead(status, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const keys = {
    appId: '1',
    key: 'clave',
    secret: 'secreto',
    cluster: 'mt1',
    host: '127.0.0.1',
    port: String((server.address() as AddressInfo).port),
    useTLS: false,
  };
  return { pusher: createPusher(keys, 200), requests };
}
const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});
const fixed = <T>(value: T) => ({ get: async () => value, reset: vi.fn() });

describe('createLiveSender (el SDK de Pusher contra un Pusher de mentira)', () => {
  it('manda el aviso como evento "update" del canal, con el mensaje en data', async () => {
    const { pusher, requests } = await fakePusher(200);

    await expect(createLiveSender(fixed(pusher))(channel, message)).resolves.toBe('sent');

    expect(requests).toEqual([
      {
        method: 'POST',
        path: '/apps/1/events',
        body: { name: 'update', channels: [channel], data: JSON.stringify(message) },
      },
    ]);
  });

  it('un 500 suelto se reintenta aquí mismo, una vez: el aviso llega sin esperar a la cola', async () => {
    const { pusher, requests } = await fakePusher(500, 200);

    await expect(createLiveSender(fixed(pusher), 0)(channel, message)).resolves.toBe('sent');
    expect(requests).toHaveLength(2);
  });

  it('Pusher sigue fallando (500): se relanza, y la cola lo reintenta', async () => {
    const { pusher } = await fakePusher(500);

    await expect(createLiveSender(fixed(pusher), 0)(channel, message)).rejects.toThrow();
  });

  it('Pusher no contesta: corta por el timeout, sin esperar al de la Lambda', async () => {
    const { pusher } = await fakePusher(null);
    const started = Date.now();

    await expect(createLiveSender(fixed(pusher), 0)(channel, message)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('Pusher dice que no (401): se descarta, y las claves se vuelven a leer', async () => {
    const { pusher, requests } = await fakePusher(401);
    const source = fixed(pusher);

    await expect(createLiveSender(source)(channel, message)).resolves.toBe('dropped');
    expect(requests).toHaveLength(1);
    expect(source.reset).toHaveBeenCalled();
  });

  it('sin claves de Pusher: se descarta sin llamar a nadie', async () => {
    await expect(createLiveSender(fixed(null))(channel, message)).resolves.toBe('dropped');
  });

  it('un canal que Pusher no admite: se descarta (reintentar no lo arregla)', async () => {
    const { pusher, requests } = await fakePusher(200);

    await expect(createLiveSender(fixed(pusher))('private-company-ácme/x', message)).resolves.toBe(
      'dropped',
    );
    expect(requests).toHaveLength(0);
  });
});

describe('readPusherKeys', () => {
  it('las claves de SSM, también con el puerto como número', () => {
    expect(
      readPusherKeys(
        JSON.stringify({
          appId: 1,
          key: 'k',
          secret: 's',
          cluster: 'mt1',
          host: 'soketi',
          port: 6001,
        }),
      ),
    ).toEqual({ appId: '1', key: 'k', secret: 's', cluster: 'mt1', host: 'soketi', port: '6001' });
  });

  it('unas claves que no se entienden: como si no hubiera (no llenan la DLQ)', () => {
    expect(readPusherKeys('{"appId": "1"}')).toBeNull();
    expect(readPusherKeys('no es json')).toBeNull();
  });
});

describe('cachedFor', () => {
  it('guarda el resultado (también "no hay") un rato, y reset lo vuelve a pedir', async () => {
    let now = 0;
    const load = vi.fn(async () => null);
    const cached = cachedFor(60_000, load, () => now);

    await cached.get();
    await cached.get();
    expect(load).toHaveBeenCalledTimes(1);

    now = 61_000;
    await cached.get();
    expect(load).toHaveBeenCalledTimes(2);

    cached.reset();
    await cached.get();
    expect(load).toHaveBeenCalledTimes(3);
  });
});
