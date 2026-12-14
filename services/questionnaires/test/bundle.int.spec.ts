// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: estas peticiones se responden antes de tocar AWS, y AWS_ENDPOINT_URL apunta a
// un puerto cerrado por si acaso.
//   npm run build -w services/questionnaires && npx vitest run services/questionnaires/test/bundle.int.spec.ts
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

/** Un evento mínimo de API Gateway REST, que llega por el recurso de su ruta. */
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

describe('el bundle de la API de questionnaires', () => {
  it('GET /questionnaires sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = await handler(event('GET', '/questionnaires'), context);
    expect(response.statusCode).toBe(401);
    expect(JSON.parse(response.body)).toMatchObject({ code: 'unauthorized' });
  });
});

describe('los bundles de los workers de questionnaires', () => {
  // Solo la API usa Nest: si un worker lo arrastra, pesa megas de más y arranca más lento.
  it.each(['parser', 'relay', 'results', 'quota'])('el %s no lleva Nest dentro', (name) => {
    const bundle = readFileSync(new URL(`../dist/${name}/index.js`, import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });

  it('quota (la saga) carga y responde a un lote vacío sin fallos', async () => {
    Object.assign(process.env, {
      QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
      DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    });
    const quota = createRequire(import.meta.url)('../dist/quota/index.js').handler as (
      event: unknown,
    ) => Promise<unknown>;
    await expect(quota({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });
});
