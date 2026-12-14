// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack (el webhook, que sí, va en webhook.int.spec.ts): AWS_ENDPOINT_URL apunta a un
// puerto cerrado por si acaso.
//   npm run build -w services/billing && npx vitest run services/billing/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Handler = (event: unknown, context?: unknown) => Promise<unknown>;
const load = (name: string): Handler =>
  createRequire(import.meta.url)(`../dist/${name}/index.js`).handler;

beforeAll(() => {
  Object.assign(process.env, {
    TABLE_NAME: 'no-existe',
    EVENT_BUS_NAME: 'no-existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    STRIPE_PARAM: '/no/existe',
    WEB_URL: 'https://app.answertrail.test',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

describe('el bundle del relay de billing', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load('relay')({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/relay/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});

describe('el bundle de la API de billing', () => {
  it('GET /billing sin sesión: 401 (sin leer SSM)', async () => {
    const response = (await load('api')(
      {
        httpMethod: 'GET',
        path: '/billing',
        resource: '/billing',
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
          path: '/dev/billing',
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
