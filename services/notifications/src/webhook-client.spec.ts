import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { postWebhook } from './webhook-client';

// Un receptor de mentira en 127.0.0.1: responde según la ruta y apunta lo que le llega.
const received: { path: string; headers: IncomingMessage['headers']; body: string }[] = [];
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({ path: request.url ?? '', headers: request.headers, body });
      if (request.url === '/ok') response.writeHead(204).end();
      else if (request.url === '/falla') response.writeHead(500).end('boom');
      else if (request.url === '/mueve') response.writeHead(302, { location: '/ok' }).end();
      // /lento: no contesta nunca
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const headers = { 'content-type': 'application/json', 'webhook-id': 'ev_1' };
const anyAddress = { timeoutMs: 500, allowAddress: () => true };

describe('postWebhook', () => {
  it('un POST con las cabeceras y el cuerpo tal cual; un 2xx vuelve con su código y lo que tardó', async () => {
    const result = await postWebhook(`${base}/ok`, headers, '{"a":1}', anyAddress);
    expect(result).toEqual({ status: 204, error: null, durationMs: expect.any(Number) });
    const last = received.at(-1);
    expect(last).toMatchObject({ path: '/ok', body: '{"a":1}' });
    expect(last?.headers).toMatchObject({
      'webhook-id': 'ev_1',
      'content-type': 'application/json',
    });
  });

  it('un 500 vuelve como 500, sin lanzar', async () => {
    await expect(postWebhook(`${base}/falla`, headers, '{}', anyAddress)).resolves.toMatchObject({
      status: 500,
      error: null,
    });
  });

  it('una redirección no se sigue: vuelve el 302 y nadie más recibe el aviso', async () => {
    const before = received.length;
    await expect(postWebhook(`${base}/mueve`, headers, '{}', anyAddress)).resolves.toMatchObject({
      status: 302,
    });
    expect(received.slice(before).map((r) => r.path)).toEqual(['/mueve']);
  });

  it('un receptor que no contesta a tiempo: error timeout', async () => {
    await expect(postWebhook(`${base}/lento`, headers, '{}', anyAddress)).resolves.toEqual({
      status: null,
      error: 'timeout',
      durationMs: expect.any(Number),
    });
  });

  it('una dirección no permitida no se toca: error blocked-address, y no llega nada', async () => {
    const before = received.length;
    const blocked = { timeoutMs: 500, allowAddress: () => false };
    // Con una IP en la URL y con un nombre que resuelve a ella.
    for (const url of [`${base}/ok`, `${base.replace('127.0.0.1', 'localhost')}/ok`]) {
      await expect(postWebhook(url, headers, '{}', blocked), url).resolves.toMatchObject({
        status: null,
        error: 'blocked-address',
      });
    }
    expect(received.length).toBe(before);
  });

  it('nadie escuchando: el error de la conexión', async () => {
    await expect(
      postWebhook('http://127.0.0.1:1/hook', headers, '{}', anyAddress),
    ).resolves.toMatchObject({ status: null, error: 'ECONNREFUSED' });
  });
});
