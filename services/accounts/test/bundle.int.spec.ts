// Prueba el bundle ya construido (dist/api/index.js), tal como lo ejecutará Lambda: arranca Nest,
// enruta, valida y responde los errores con su forma. No necesita LocalStack: estas peticiones
// se responden antes de tocar AWS, y AWS_ENDPOINT_URL apunta a un puerto cerrado por si acaso.
//   npm run build -w services/accounts && npx vitest run services/accounts/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Response = { statusCode: number; body: string };
type Handler = (event: unknown, context: unknown) => Promise<Response>;

let handler: Handler;

beforeAll(() => {
  Object.assign(process.env, {
    TABLE_NAME: 'no-existe',
    JWT_PRIVATE_KEY_PARAM: '/no/existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    GOOGLE_CLIENT_ID: 'cid',
    COOKIE_SECURE: 'false',
    EVENT_BUS_NAME: 'no-existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
  handler = createRequire(import.meta.url)('../dist/api/index.js').handler;
});

/**
 * Un evento mínimo de API Gateway REST, como lo manda con nuestras rutas: "/me" llega por el
 * recurso /me, y "/auth/google" por /auth/{proxy+}, con proxy = "google".
 */
function event(httpMethod: string, path: string, body?: unknown, contentType = 'application/json') {
  const [, prefix, ...rest] = path.split('/');
  const proxy = rest.join('/');
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    httpMethod,
    path,
    resource: proxy ? `/${prefix}/{proxy+}` : `/${prefix}`,
    headers: { 'content-type': contentType },
    multiValueHeaders: { 'content-type': [contentType] },
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: proxy ? { proxy } : null,
    stageVariables: null,
    body: body === undefined ? null : raw,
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

const context = { awsRequestId: 'test', getRemainingTimeInMillis: () => 10_000 };

describe('el bundle de la API de accounts', () => {
  it('GET /me sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = await handler(event('GET', '/me'), context);
    expect(response.statusCode).toBe(401);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'unauthorized' });
  });

  it('las rutas del equipo y de las llaves existen y piden sesión: 401 sin cookie', async () => {
    for (const [method, path] of [
      ['GET', '/team'],
      ['POST', '/team/invites'],
      ['DELETE', '/team/invites/eva@acme.com'],
      ['DELETE', '/team/users/u_2'],
      ['GET', '/keys'],
      ['POST', '/keys'],
      ['DELETE', '/keys/k_01KCB8Z7V3M4N5P6Q7R8S9T0VW'],
    ] as const) {
      const response = await handler(event(method, path), context);
      expect(response.statusCode, `${method} ${path}`).toBe(401);
    }
  });

  it('POST /auth/google con {}: 400 { code: "invalid-body" }', async () => {
    const response = await handler(event('POST', '/auth/google', {}), context);
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'invalid-body' });
  });

  // Login CSRF: otra web podría enviar un formulario con el token de Google del atacante y dejar
  // al visitante dentro de la cuenta del atacante. Las APIs solo aceptan JSON.
  it('POST /auth/google como formulario: 400 { code: "invalid-body" }', async () => {
    const form = event(
      'POST',
      '/auth/google',
      'idToken=a.b.c',
      'application/x-www-form-urlencoded',
    );
    const response = await handler(form, context);
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'invalid-body' });
  });
});

describe('el bundle del relay de accounts', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    const relay = createRequire(import.meta.url)('../dist/relay/index.js').handler as (
      event: unknown,
    ) => Promise<unknown>;
    await expect(relay({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/relay/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle del authorizer de accounts', () => {
  it('el authorizer no lleva Nest dentro', () => {
    // Solo verifica un JWT: Nest y Express no pintan nada ahí (antes pesaba 5,3 MB por ellos).
    const bundle = readFileSync(new URL('../dist/authorizer/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de limits de accounts (los límites del plan)', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    Object.assign(process.env, {
      QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
      DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    });
    const limits = createRequire(import.meta.url)('../dist/limits/index.js').handler as (
      event: unknown,
    ) => Promise<unknown>;
    await expect(limits({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/limits/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});
