// Prueba los bundles ya construidos (dist/<handler>/index.js), tal como los ejecutará Lambda. No
// necesita LocalStack: estas peticiones se responden antes de tocar AWS, y AWS_ENDPOINT_URL apunta a
// un puerto cerrado por si acaso.
//   npm run build -w services/documents && npx vitest run services/documents/test/bundle.int.spec.ts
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
