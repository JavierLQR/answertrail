// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: AWS_ENDPOINT_URL apunta a un puerto cerrado por si acaso.
//   npm run build -w services/emails && npx vitest run services/emails/test/bundle.int.spec.ts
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
    TABLE_NAME: 'no-existe',
    BREVO_PARAM: '/no/existe',
    UNSUBSCRIBE_SECRET_PARAM: '/no/existe',
    UNSUBSCRIBE_URL: 'http://localhost:3000/api/emails/unsubscribe',
    WEB_URL: 'http://localhost:3000',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

/** Un evento mínimo de API Gateway REST por /emails/{proxy+}, con su query y su cuerpo. */
function apiEvent(httpMethod: string, token: string, body?: string, contentType?: string) {
  const headers = contentType ? { 'content-type': contentType } : {};
  return {
    httpMethod,
    path: '/emails/unsubscribe',
    resource: '/emails/{proxy+}',
    headers,
    multiValueHeaders: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, [v]])),
    queryStringParameters: { token },
    multiValueQueryStringParameters: { token: [token] },
    pathParameters: { proxy: 'unsubscribe' },
    stageVariables: null,
    body: body ?? null,
    isBase64Encoded: false,
    requestContext: {
      httpMethod,
      path: '/dev/emails/unsubscribe',
      stage: 'dev',
      requestId: 'test',
      identity: { sourceIp: '127.0.0.1' },
    },
  };
}

const context = { awsRequestId: 'test', getRemainingTimeInMillis: () => 10_000 };
// Con un evento de API Gateway REST, el adaptador devuelve las cabeceras en multiValueHeaders.
type Response = { statusCode: number; body: string; multiValueHeaders?: Record<string, string[]> };

describe('el bundle del consumer de emails', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('consumer')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/consumer/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de la API de emails (la baja)', () => {
  it('GET con un token que no lo es: 400 y una página que lo dice (sin leer el secreto)', async () => {
    const response = (await load('api')(apiEvent('GET', 'basura'), context)) as Response;
    expect(response.statusCode).toBe(400);
    expect(response.multiValueHeaders?.['content-type']?.[0]).toContain('text/html');
    expect(response.body).toContain('no es válido');
  });

  it('el POST de un clic llega como formulario (RFC 8058): también se atiende', async () => {
    const response = (await load('api')(
      apiEvent('POST', 'basura', 'List-Unsubscribe=One-Click', 'application/x-www-form-urlencoded'),
      context,
    )) as Response;
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('no es válido');
  });
});
