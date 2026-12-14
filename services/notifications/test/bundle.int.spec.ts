// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: AWS_ENDPOINT_URL apunta a un puerto cerrado por si acaso.
//   npm run build -w services/notifications && npx vitest run services/notifications/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Handler = (event: unknown, context?: unknown) => Promise<unknown>;
const load = (name: string): Handler =>
  createRequire(import.meta.url)(`../dist/${name}/index.js`).handler;

beforeAll(() => {
  Object.assign(process.env, {
    QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
    DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    PUSHER_PARAM: '/no/existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    TABLE_NAME: 'no-existe',
    WEBHOOKS_PARAM_PREFIX: '/no/existe/',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

describe('el bundle de sender', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('sender')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/sender/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de live', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('live')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/live/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });

  it('conserva el nombre de AbortSignal: node-fetch reconoce por él la señal del timeout de Pusher', () => {
    // Sin keepNames, esbuild la renombra (AbortSignal2) al chocar con otra, y node-fetch rechaza la
    // señal: con timeout, ningún aviso llegaba a Pusher.
    const bundle = readFileSync(new URL('../dist/live/index.js', import.meta.url), 'utf8');
    expect(bundle).toMatch(/__name\((this|AbortSignal\d*), "AbortSignal"\)/);
  });
});

/** Un evento mínimo de API Gateway REST, que llega por el recurso de su ruta. */
function apiEvent(httpMethod: string, path: string, body: unknown) {
  return {
    httpMethod,
    path,
    resource: path,
    headers: { 'content-type': 'application/json' },
    multiValueHeaders: { 'content-type': ['application/json'] },
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body: JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      httpMethod,
      path: `/dev${path}`,
      stage: 'dev',
      requestId: 'test',
      identity: { sourceIp: '127.0.0.1' },
    },
  };
}

describe('el bundle de la API de notifications', () => {
  it('las rutas del webhook existen y piden sesión: 401 sin cookie', async () => {
    for (const [method, path] of [
      ['GET', '/webhook'],
      ['PUT', '/webhook'],
      ['DELETE', '/webhook'],
      ['POST', '/webhook/secret'],
      ['GET', '/webhook/deliveries'],
    ] as const) {
      const response = (await load('api')(apiEvent(method, path, {}), {
        awsRequestId: 'test',
        getRemainingTimeInMillis: () => 10_000,
      })) as { statusCode: number };
      expect(response.statusCode, `${method} ${path}`).toBe(401);
    }
  });

  it('POST /realtime/auth sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = (await load('api')(
      apiEvent('POST', '/realtime/auth', { socketId: '1.2', channelName: 'private-company-acme' }),
      { awsRequestId: 'test', getRemainingTimeInMillis: () => 10_000 },
    )) as { statusCode: number; body: string };

    expect(response.statusCode).toBe(401);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'unauthorized' });
  });
});
