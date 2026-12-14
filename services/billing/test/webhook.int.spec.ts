// El webhook de Stripe en el bundle ya construido (dist/api/index.js), tal como lo ejecutará Lambda:
// necesita SSM (las claves de Stripe) y una tabla, de usar y tirar en el LocalStack de ensayo.
//   npm run build -w services/billing
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/billing/test/webhook.int.spec.ts
import { createRequire } from 'node:module';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DeleteParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

type Handler = (event: unknown, context?: unknown) => Promise<unknown>;
const load = (name: string): Handler =>
  createRequire(import.meta.url)(`../dist/${name}/index.js`).handler;

const stamp = Date.now();
const tableName = `answertrail-billing-bundle-${stamp}`;
const stripeParam = `/answertrail-bundle-${stamp}/stripe`;
const WEBHOOK_SECRET = 'whsec_bundle_de_mentira';
const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const dynamo = new DynamoDBClient(aws);
const ssm = new SSMClient(aws);

beforeAll(async () => {
  Object.assign(process.env, {
    TABLE_NAME: tableName,
    EVENT_BUS_NAME: 'no-existe',
    JWT_PUBLIC_KEY_PARAM: '/no/existe',
    STRIPE_PARAM: stripeParam,
    WEB_URL: 'https://app.answertrail.test',
    AWS_ENDPOINT_URL: endpoint,
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
  });
  await dynamo.send(
    new CreateTableCommand({
      TableName: tableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: 'PK', AttributeType: 'S' },
        { AttributeName: 'SK', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
    }),
  );
  await waitUntilTableExists({ client: dynamo, maxWaitTime: 30 }, { TableName: tableName });
});

afterAll(async () => {
  await dynamo.send(new DeleteTableCommand({ TableName: tableName }));
  await ssm.send(new DeleteParameterCommand({ Name: stripeParam })).catch(() => undefined);
});

/** Una petición de API Gateway (REST, proxy) como la recibe la Lambda: las cabeceras van dos veces. */
function apiEvent(method: string, path: string, body: string | null, headers = {}) {
  return {
    httpMethod: method,
    path,
    resource: path,
    headers,
    multiValueHeaders: Object.fromEntries(Object.entries(headers).map(([name, v]) => [name, [v]])),
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body,
    isBase64Encoded: false,
    requestContext: {
      httpMethod: method,
      path: `/dev${path}`,
      stage: 'dev',
      requestId: 'test',
      identity: { sourceIp: '127.0.0.1' },
    },
  };
}
const context = { awsRequestId: 'test', getRemainingTimeInMillis: () => 10_000 };
const call = async (event: object) =>
  (await load('api')(event, context)) as { statusCode: number; body: string };

describe('el webhook de Stripe (bundle de la API de billing)', () => {
  it('el webhook no pide sesión y comprueba la firma sobre el cuerpo tal cual llegó', async () => {
    // Con espacios y saltos de línea: si Nest lo volviera a escribir desde el JSON, la firma fallaría.
    const payload =
      '{\n  "id": "evt_bundle",  "object": "event",\n  "type": "invoice.paid", "created": 1797156000,\n  "data": { "object": {} }\n}';
    const webhook = (signature: string) =>
      call(
        apiEvent('POST', '/billing/webhook', payload, {
          'Content-Type': 'application/json; charset=utf-8',
          'Stripe-Signature': signature,
        }),
      );
    const sign = (secret: string) =>
      new Stripe('sk_test_de_mentira').webhooks.generateTestHeaderString({ payload, secret });

    // Sin claves de Stripe en SSM: 503.
    const missing = await webhook(sign(WEBHOOK_SECRET));
    expect(missing.statusCode).toBe(503);
    expect(JSON.parse(missing.body)).toMatchObject({ code: 'billing-not-configured' });

    await ssm.send(
      new PutParameterCommand({
        Name: stripeParam,
        Type: 'SecureString',
        Value: JSON.stringify({ secretKey: 'sk_test_de_mentira', webhookSecret: WEBHOOK_SECRET }),
      }),
    );
    const forged = await webhook(sign('whsec_otro'));
    expect(forged.statusCode).toBe(400);
    expect(JSON.parse(forged.body)).toMatchObject({ code: 'invalid-signature' });

    const good = await webhook(sign(WEBHOOK_SECRET));
    expect(good.statusCode).toBe(200);
    expect(JSON.parse(good.body)).toEqual({ received: true });

    // Quitar las claves vale al momento: no se quedan en la caché del contenedor.
    await ssm.send(new DeleteParameterCommand({ Name: stripeParam }));
    expect((await webhook(sign(WEBHOOK_SECRET))).statusCode).toBe(503);
  });
});
