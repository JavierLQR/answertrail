// El almacén de audit contra DynamoDB de LocalStack: cada ejecución crea su tabla y la borra.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/audit/test/store.int.spec.ts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuditRecord } from '../src/domain/types';
import { createAuditStore } from '../src/store/audit-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-audit-it-${Date.now()}`;
const store = createAuditStore(doc, tableName);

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

const entry = (companyId: string, n: number): AuditRecord => ({
  companyId,
  eventId: `ev-${String(n).padStart(3, '0')}`,
  occurredAt: new Date(Date.UTC(2026, 11, 13, 10, 0, n)).toISOString(),
  type: 'DocumentReceived',
  actorId: n % 2 ? 'u_1' : null,
  correlationId: `c-${n}`,
  data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: `doc-${n}.pdf` },
});

describe('el almacén de audit', () => {
  it('una entrada se guarda una vez, con sus datos tal cual y su caducidad (un año)', async () => {
    const record = entry('acme', 1);
    await expect(store.saveEntry(record)).resolves.toBe(true);
    await expect(store.saveEntry(record)).resolves.toBe(false);
    const { Item } = await doc.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: 'COMPANY#acme', SK: `AT#${record.occurredAt}#${record.eventId}` },
      }),
    );
    expect(Item).toMatchObject({ type: 'entry', eventType: 'DocumentReceived', data: record.data });
    const year = Date.parse(record.occurredAt) / 1000 + 365 * 24 * 3600;
    expect(Item?.expiresAt).toBe(year);
  });

  it('del más nuevo al más viejo, de 25 en 25 con cursor, y cada empresa lo suyo', async () => {
    for (let n = 1; n <= 27; n += 1) await store.saveEntry(entry('lista', n));
    await store.saveEntry(entry('otra', 99));
    const first = await store.listEntries('lista');
    expect(first.items).toHaveLength(25);
    expect(first.items[0]).toEqual(entry('lista', 27));
    expect(first.nextCursor).not.toBeNull();
    const rest = await store.listEntries('lista', first.nextCursor!);
    expect(rest.items.map((item) => item.eventId)).toEqual(['ev-002', 'ev-001']);
    expect(rest.nextCursor).toBeNull();
    await expect(store.listEntries('otra')).resolves.toMatchObject({
      items: [{ eventId: 'ev-099' }],
    });
  });

  it('una entrada de un tipo que esta versión ya no conoce se lista igual (no rompe la página)', async () => {
    await doc.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: 'COMPANY#viejo',
          SK: 'AT#2026-12-13T10:00:00.000Z#ev-viejo',
          type: 'entry',
          eventId: 'ev-viejo',
          occurredAt: '2026-12-13T10:00:00.000Z',
          eventType: 'TipoRetirado',
          correlationId: 'c-viejo',
          data: {},
          expiresAt: 2_000_000_000,
        },
      }),
    );
    await expect(store.listEntries('viejo')).resolves.toMatchObject({
      items: [{ eventId: 'ev-viejo', type: 'TipoRetirado' }],
    });
  });

  it('los nombres: se guardan y se refrescan', async () => {
    const person = { companyId: 'nombres', actorId: 'u_2', name: 'Eva', kind: 'person' as const };
    await store.saveActor(person);
    await store.saveActor({ ...person, name: 'Eva B.' });
    await store.saveActor({ companyId: 'nombres', actorId: 'key:k_1', name: 'ERP', kind: 'key' });
    const actors = await store.listActors('nombres');
    expect(actors.sort((a, b) => a.actorId.localeCompare(b.actorId))).toEqual([
      { companyId: 'nombres', actorId: 'key:k_1', name: 'ERP', kind: 'key' },
      { companyId: 'nombres', actorId: 'u_2', name: 'Eva B.', kind: 'person' },
    ]);
    // Los nombres no se cuelan entre las entradas.
    await expect(store.listEntries('nombres')).resolves.toEqual({ items: [], nextCursor: null });
  });
});
