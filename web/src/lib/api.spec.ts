import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { api, ApiError, UnauthorizedError } from './api';

const Me = z.object({ name: z.string() });

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  });

/** Un fetch de mentira: responde por ruta, en orden, y apunta cada llamada. */
function fakeFetch(routes: Record<string, Array<() => Response | Promise<Response>>>) {
  const calls: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    calls.push(url);
    const next = routes[url]?.shift();
    if (!next) throw new Error(`Llamada inesperada a ${url}`);
    return next();
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api', () => {
  it('GET correcto: valida la respuesta con el esquema', async () => {
    fakeFetch({ '/api/me': [() => reply(200, { name: 'Ana', extra: true })] });
    await expect(api('/me', { schema: Me })).resolves.toEqual({ name: 'Ana' });
  });

  it('401 → refresca una vez y repite: devuelve los datos', async () => {
    const calls = fakeFetch({
      '/api/me': [
        () => reply(401, { code: 'invalid-token', message: '' }),
        () => reply(200, { name: 'Ana' }),
      ],
      '/api/auth/refresh': [() => reply(204)],
    });
    await expect(api('/me', { schema: Me })).resolves.toEqual({ name: 'Ana' });
    expect(calls).toEqual(['/api/me', '/api/auth/refresh', '/api/me']);
  });

  it('dos peticiones con 401 a la vez → un solo refresco y las dos resuelven', async () => {
    let finishRefresh!: () => void;
    const calls = fakeFetch({
      '/api/me': [
        () => reply(401, { code: 'invalid-token', message: '' }),
        () => reply(401, { code: 'invalid-token', message: '' }),
        () => reply(200, { name: 'Ana' }),
        () => reply(200, { name: 'Ana' }),
      ],
      // El refresco tarda: las dos peticiones lo esperan a la vez.
      '/api/auth/refresh': [
        () => new Promise<Response>((resolve) => (finishRefresh = () => resolve(reply(204)))),
      ],
    });
    const both = Promise.all([api('/me', { schema: Me }), api('/me', { schema: Me })]);
    await vi.waitFor(() => expect(finishRefresh).toBeTypeOf('function'));
    finishRefresh();
    await expect(both).resolves.toEqual([{ name: 'Ana' }, { name: 'Ana' }]);
    expect(calls.filter((url) => url === '/api/auth/refresh')).toHaveLength(1);
  });

  it('si el refresco falla → UnauthorizedError, sin bucle', async () => {
    const calls = fakeFetch({
      '/api/me': [() => reply(401, { code: 'invalid-token', message: '' })],
      '/api/auth/refresh': [() => reply(401, { code: 'invalid-refresh', message: '' })],
    });
    await expect(api('/me', { schema: Me })).rejects.toBeInstanceOf(UnauthorizedError);
    expect(calls).toEqual(['/api/me', '/api/auth/refresh']);
  });

  it('un 403 con { code: "not-invited" } → ApiError con code not-invited', async () => {
    fakeFetch({
      '/api/auth/google': [() => reply(403, { code: 'not-invited', message: 'Sin acceso' })],
    });
    const error = await api('/auth/google', { method: 'POST', body: {} }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect(error).toMatchObject({ status: 403, code: 'not-invited' });
  });

  it('las rutas /auth/* no disparan refresco', async () => {
    const calls = fakeFetch({
      '/api/auth/google': [() => reply(401, { code: 'invalid-google-token', message: '' })],
    });
    await expect(api('/auth/google', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 401,
      code: 'invalid-google-token',
    });
    expect(calls).toEqual(['/api/auth/google']);
  });

  it('dos pestañas con 401 a la vez → refrescan por turnos, nunca a la vez', async () => {
    // Cada pestaña tiene su propia copia del módulo; lo único que comparten es el navegador:
    // sus cookies y navigator.locks (aquí, un candado de mentira que encola las llamadas).
    let queue: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, run: () => Promise<unknown>) => {
          const turn = queue.then(run);
          queue = turn.catch(() => undefined);
          return turn;
        },
      },
    });
    let inFlight = 0;
    let maxInFlight = 0;
    const refresh = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      return reply(204);
    };
    fakeFetch({
      '/api/me': [
        () => reply(401, { code: 'invalid-token', message: '' }),
        () => reply(401, { code: 'invalid-token', message: '' }),
        () => reply(200, { name: 'Ana' }),
        () => reply(200, { name: 'Ana' }),
      ],
      '/api/auth/refresh': [refresh, refresh],
    });
    vi.resetModules();
    const tabA = await import('./api');
    vi.resetModules();
    const tabB = await import('./api');
    await expect(
      Promise.all([tabA.api('/me', { schema: Me }), tabB.api('/me', { schema: Me })]),
    ).resolves.toEqual([{ name: 'Ana' }, { name: 'Ana' }]);
    expect(maxInFlight).toBe(1);
  });
});
