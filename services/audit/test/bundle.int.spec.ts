// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: AWS_ENDPOINT_URL apunta a un puerto cerrado por si acaso.
//   npm run build -w services/audit && npx vitest run services/audit/test/bundle.int.spec.ts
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
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

describe('el bundle del consumer de audit', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('consumer')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/consumer/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de la API de audit', () => {
  it('GET /audit sin sesión: 401', async () => {
    const response = (await load('api')(
      {
        httpMethod: 'GET',
        path: '/audit',
        resource: '/audit',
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
          path: '/dev/audit',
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
