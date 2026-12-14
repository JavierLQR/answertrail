// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: AWS_ENDPOINT_URL apunta a un puerto cerrado por si acaso.
//   npm run build -w services/usage && npx vitest run services/usage/test/bundle.int.spec.ts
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
    EVENT_BUS_NAME: 'no-existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

describe('el bundle del consumer de usage', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('consumer')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/consumer/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de la API de usage', () => {
  it('GET /usage sin sesión: 401', async () => {
    const response = (await load('api')(
      {
        httpMethod: 'GET',
        path: '/usage',
        resource: '/usage',
        headers: {},
        multiValueHeaders: {},
        queryStringParameters: null,
        multiValueQueryStringParameters: null,
        pathParameters: null,
        stageVariables: null,
        body: null,
        isBase64Encoded: false,
        requestContext: {
          httpMethod: 'GET',
          path: '/dev/usage',
          stage: 'dev',
          requestId: 'test',
          identity: { sourceIp: '127.0.0.1' },
        },
      },
      { awsRequestId: 'test', getRemainingTimeInMillis: () => 10_000 },
    )) as { statusCode: number };
    expect(response.statusCode).toBe(401);
  });
});
