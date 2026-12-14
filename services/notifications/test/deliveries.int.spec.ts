// El registro de entregas contra DynamoDB de LocalStack: cada ejecución crea su tabla y la borra.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/notifications/test/deliveries.int.spec.ts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDeliveriesStore } from '../src/store/deliveries-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-notifications-it-${Date.now()}`;
const store = createDeliveriesStore(doc, tableName);

const attempt = (companyId: string, n: number) => ({
  companyId,
  eventType: 'QuestionnaireApproved',
  questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  webhookId: `ev_${n}`,
  attempt: n,
  status: n % 2 ? 500 : null,
  durationMs: 10 + n,
  error: n % 2 ? null : 'timeout',
  url: 'https://erp.acme.com/hook',
  createdAt: '2026-12-13T10:00:00.000Z',
  expiresAt: 2_000_000_000,
});

beforeAll(async () => {
  await client.send(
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
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
});

afterAll(async () => {
  await client.send(new DeleteTableCommand({ TableName: tableName }));
});

describe('el registro de entregas', () => {
  it('cada intento es un DELIVERY#<ulid> nuevo de su empresa, con su TTL', async () => {
    await store.saveDelivery(attempt('acme', 1));
    const { Items = [] } = await doc.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': 'COMPANY#acme' },
      }),
    );
    expect(Items).toHaveLength(1);
    expect(Items[0]).toMatchObject({
      SK: expect.stringMatching(/^DELIVERY#[0-9A-HJKMNP-TV-Z]{26}$/),
      type: 'delivery',
      webhookId: 'ev_1',
      status: 500,
      expiresAt: 2_000_000_000,
    });
  });

  it('las últimas 50, la más nueva primero, solo de su empresa; sin código o sin error, null', async () => {
    for (let n = 2; n <= 52; n++) await store.saveDelivery(attempt('acme', n));
    await store.saveDelivery(attempt('globex', 99));
    const latest = await store.listDeliveries('acme');
    expect(latest).toHaveLength(50);
    expect(latest.slice(0, 3).map((d) => d.webhookId)).toEqual(['ev_52', 'ev_51', 'ev_50']);
    expect(latest[0]).toMatchObject({ companyId: 'acme', status: null, error: 'timeout' });
    expect(latest[1]).toMatchObject({ status: 500, error: null });
    expect((await store.listDeliveries('globex')).map((d) => d.webhookId)).toEqual(['ev_99']);
  });
});
