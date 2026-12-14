// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: estas peticiones se responden antes de tocar AWS, y AWS_ENDPOINT_URL apunta a
// un puerto cerrado por si acaso.
//   npm run build -w services/documents && npx vitest run services/documents/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Response = { statusCode: number; body: string };
type Handler = (event: unknown, context: unknown) => Promise<Response>;

let handler: Handler;

beforeAll(() => {
  Object.assign(process.env, {
    TABLE_NAME: 'no-existe',
    BUCKET_NAME: 'no-existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
  handler = createRequire(import.meta.url)('../dist/api/index.js').handler;
});

/** Un evento mínimo de API Gateway REST para "/documents", que llega por el recurso /documents. */
function event(httpMethod: string, path: string) {
  return {
    httpMethod,
    path,
    resource: path,
    headers: {},
    multiValueHeaders: {},
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body: null,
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

describe('el bundle de la API de documents', () => {
  it('GET /documents sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = await handler(event('GET', '/documents'), context);
    expect(response.statusCode).toBe(401);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'unauthorized' });
  });
});

describe('los bundles de los workers de documents', () => {
  // Solo la API usa Nest: si un worker lo arrastra, pesa megas de más y arranca más lento.
  it.each(['extractor', 'relay', 'indexed', 'limits'])('el %s no lleva Nest dentro', (name) => {
    const bundle = readFileSync(new URL(`../dist/${name}/index.js`, import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });

  it('limits (los límites del plan) carga y responde a un lote vacío sin fallos', async () => {
    Object.assign(process.env, {
      QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
      DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    });
    const limits = createRequire(import.meta.url)('../dist/limits/index.js').handler as (
      event: unknown,
    ) => Promise<unknown>;
    await expect(limits({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });
});
