// El almacén de emails contra DynamoDB de LocalStack: cada ejecución crea su tabla y la borra.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/emails/test/store.int.spec.ts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createEmailsStore } from '../src/store/emails-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-emails-it-${Date.now()}`;
const store = createEmailsStore(doc, tableName);

const raw = async (PK: string, SK: string) =>
  (await doc.send(new GetCommand({ TableName: tableName, Key: { PK, SK } }))).Item;

const sending = (eventId: string, createdAt = '2026-12-13T10:00:00.000Z') => ({
  companyId: 'acme',
  eventId,
  template: 'invitation' as const,
  to: 'bob@acme.com',
  status: 'SENDING' as const,
  createdAt,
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

describe('el almacén de emails', () => {
  it('un contacto: se guarda (CONTACT#), se lee, guardarlo otra vez no borra la baja, y se quita', async () => {
    const eva = {
      companyId: 'acme',
      userId: 'u_2',
      email: 'eva@acme.com',
      name: 'Eva',
      role: 'member' as const,
    };
    await store.saveContact(eva);
    expect(await raw('COMPANY#acme', 'CONTACT#u_2')).toMatchObject({
      type: 'contact',
      email: 'eva@acme.com',
    });
    await expect(store.getContact('acme', 'u_2')).resolves.toEqual(eva);
    await expect(store.unsubscribe('acme', 'u_2', '2026-12-13T11:00:00.000Z')).resolves.toBe(true);
    await store.saveContact({ ...eva, name: 'Eva B.' });
    await expect(store.getContact('acme', 'u_2')).resolves.toEqual({
      ...eva,
      name: 'Eva B.',
      unsubscribedAt: '2026-12-13T11:00:00.000Z',
    });
    await store.removeContact('acme', 'u_2', '2026-12-13T12:00:00.000Z');
    await expect(store.getContact('acme', 'u_2')).resolves.toBeUndefined();
    // Queda una lápida sin sus datos, con TTL, y un UserJoined tardío no la deshace.
    const tombstone = await raw('COMPANY#acme', 'CONTACT#u_2');
    expect(tombstone).toMatchObject({
      removedAt: '2026-12-13T12:00:00.000Z',
      expiresAt: expect.any(Number),
    });
    expect(tombstone?.email).toBeUndefined();
    await store.saveContact(eva);
    await expect(store.getContact('acme', 'u_2')).resolves.toBeUndefined();
    // Darse de baja sin haber sido nunca contacto: false.
    await expect(store.unsubscribe('acme', 'u_nadie', '2026-12-13T12:00:00.000Z')).resolves.toBe(
      false,
    );
  });

  it('la reserva de un envío: la primera vez es nuestra; en curso, busy; terminada, done', async () => {
    const stale = '2026-12-13T09:58:00.000Z';
    await expect(store.claimSend(sending('ev_1'), stale)).resolves.toBe('claimed');
    expect(await raw('COMPANY#acme', 'SEND#ev_1')).toMatchObject({
      type: 'send',
      status: 'SENDING',
      to: 'bob@acme.com',
      expiresAt: 2_000_000_000,
    });
    await expect(store.claimSend(sending('ev_1'), stale)).resolves.toBe('busy');
    await store.finishSend('acme', 'ev_1', { status: 'SENT', messageId: '<m1@brevo>' });
    await expect(store.claimSend(sending('ev_1'), stale)).resolves.toBe('done');
    expect(await raw('COMPANY#acme', 'SEND#ev_1')).toMatchObject({
      status: 'SENT',
      messageId: '<m1@brevo>',
    });
  });

  it('una reserva abandonada (más vieja que staleBefore) se retoma; una soltada, también', async () => {
    await store.claimSend(sending('ev_2', '2026-12-13T09:50:00.000Z'), '2026-12-13T09:40:00.000Z');
    await expect(
      store.claimSend(sending('ev_2', '2026-12-13T10:00:00.000Z'), '2026-12-13T09:58:00.000Z'),
    ).resolves.toBe('claimed');
    await store.releaseSend('acme', 'ev_2');
    expect(await raw('COMPANY#acme', 'SEND#ev_2')).toBeUndefined();
    await expect(store.claimSend(sending('ev_2'), '2026-12-13T09:58:00.000Z')).resolves.toBe(
      'claimed',
    );
  });

  it('un envío que no salió guarda su motivo', async () => {
    await store.claimSend(sending('ev_3'), '2026-12-13T09:58:00.000Z');
    await store.finishSend('acme', 'ev_3', { status: 'SKIPPED', reason: 'no-key' });
    expect(await raw('COMPANY#acme', 'SEND#ev_3')).toMatchObject({
      status: 'SKIPPED',
      reason: 'no-key',
    });
  });

  it('los admins de una empresa: sin miembros, sin quitados y sin los de otra empresa', async () => {
    const contact = (companyId: string, userId: string, role: 'admin' | 'member') => ({
      companyId,
      userId,
      email: `${userId}@${companyId}.com`,
      name: userId,
      role,
    });
    await store.saveContact(contact('omega', 'u_1', 'admin'));
    await store.saveContact(contact('omega', 'u_2', 'member'));
    await store.saveContact(contact('omega', 'u_3', 'admin'));
    await store.saveContact(contact('omega', 'u_4', 'admin'));
    await store.removeContact('omega', 'u_4', '2026-12-13T10:00:00.000Z');
    await store.saveContact(contact('sigma', 'u_5', 'admin'));
    await store.claimSend({ ...sending('ev_9'), companyId: 'omega' }, '2026-12-13T09:58:00.000Z');
    const admins = await store.listAdmins('omega');
    expect(admins.map((admin) => admin.userId)).toEqual(['u_1', 'u_3']);
    expect(admins[0]).toEqual(contact('omega', 'u_1', 'admin'));
  });

  it('un envío de un aviso del plan guarda su plantilla (a cada admin, con su id)', async () => {
    await store.claimSend(
      { ...sending('ev_10:u_1'), template: 'trial-ending' },
      '2026-12-13T09:58:00.000Z',
    );
    expect(await raw('COMPANY#acme', 'SEND#ev_10:u_1')).toMatchObject({
      template: 'trial-ending',
      status: 'SENDING',
    });
  });
});
