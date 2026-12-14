// El almacén de billing contra DynamoDB de LocalStack: cada ejecución crea su tabla y la borra.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/billing/test/store.int.spec.ts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SubscriptionState } from '../src/domain/types';
import { createBillingStore } from '../src/store/billing-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-billing-it-${Date.now()}`;
const store = createBillingStore(doc, tableName);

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

const items = async (companyId: string, sk: string) =>
  (
    await doc.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: { ':pk': `COMPANY#${companyId}`, ':sk': sk },
      }),
    )
  ).Items ?? [];

const live: SubscriptionState = {
  plan: 'pro',
  interval: 'month',
  status: 'trialing',
  trialEndsAt: '2026-12-27T10:00:00.000Z',
  currentPeriodEnd: '2026-12-27T10:00:00.000Z',
  cancelAt: null,
  subscriptionId: 'sub_1',
  trialUsed: true,
};
const ended = (subscriptionId: string): SubscriptionState => ({
  plan: 'free',
  interval: null,
  status: 'canceled',
  trialEndsAt: null,
  currentPeriodEnd: null,
  cancelAt: null,
  subscriptionId,
  trialUsed: false,
});

describe('el almacén de billing', () => {
  it('sin ficha, una empresa está en free, sin cliente ni estado', async () => {
    await expect(store.getSubscription('nadie')).resolves.toEqual({
      plan: 'free',
      interval: null,
      status: 'none',
      trialEndsAt: null,
      currentPeriodEnd: null,
      cancelAt: null,
      customerId: null,
      subscriptionId: null,
      trialUsed: false,
    });
  });

  it('el cliente de Stripe: gana el primero; los dos llevan de vuelta a la empresa', async () => {
    const saved = await Promise.all([
      store.saveCustomer('acme', 'cus_a'),
      store.saveCustomer('acme', 'cus_b'),
    ]);
    expect(saved[0]).toBe(saved[1]);
    await expect(store.getSubscription('acme')).resolves.toMatchObject({ customerId: saved[0] });
    await expect(store.findCompany('cus_a')).resolves.toBe('acme');
    await expect(store.findCompany('cus_b')).resolves.toBe('acme');
    await expect(store.findCompany('cus_x')).resolves.toBeNull();
  });

  it('una suscripción en marcha se escribe; una que acabó solo pisa la suya', async () => {
    await store.saveCustomer('beta', 'cus_beta');
    await expect(store.applySubscription('beta', live)).resolves.toBe(true);
    await expect(store.applySubscription('beta', ended('sub_viejo'))).resolves.toBe(false);
    await expect(store.getSubscription('beta')).resolves.toEqual({
      ...live,
      customerId: 'cus_beta',
    });
    await expect(store.applySubscription('beta', ended('sub_1'))).resolves.toBe(true);
    // La prueba usada no se olvida aunque el estado nuevo no la traiga.
    await expect(store.getSubscription('beta')).resolves.toEqual({
      ...ended('sub_1'),
      customerId: 'cus_beta',
      trialUsed: true,
    });
  });

  it('una suscripción que acabó en una empresa sin ninguna: free', async () => {
    await expect(store.applySubscription('gamma', ended('sub_9'))).resolves.toBe(true);
    await expect(store.getSubscription('gamma')).resolves.toMatchObject({
      plan: 'free',
      status: 'canceled',
    });
  });

  it('el plan puesto a mano (set-plan.sh): activo y sin periodo; free, sin estado', async () => {
    await store.saveCustomer('delta', 'cus_delta');
    await store.setPlan('delta', 'business');
    await expect(store.getSubscription('delta')).resolves.toEqual({
      plan: 'business',
      interval: null,
      status: 'active',
      trialEndsAt: null,
      currentPeriodEnd: null,
      cancelAt: null,
      customerId: 'cus_delta',
      subscriptionId: null,
      trialUsed: false,
    });
    await store.setPlan('delta', 'free');
    await expect(store.getSubscription('delta')).resolves.toMatchObject({
      plan: 'free',
      status: 'none',
      customerId: 'cus_delta',
    });
  });

  it('un plan a mano tras una suscripción de Stripe que acabó: la olvida (pagar no queda bloqueado)', async () => {
    await store.applySubscription('omega', ended('sub_viejo'));
    await store.setPlan('omega', 'pro');
    await expect(store.getSubscription('omega')).resolves.toMatchObject({
      plan: 'pro',
      status: 'active',
      subscriptionId: null,
    });
  });

  it('la cancelación al final del periodo se guarda, y se quita si ya no se cancela', async () => {
    await store.applySubscription('kappa', { ...live, cancelAt: '2026-12-27T10:00:00.000Z' });
    await expect(store.getSubscription('kappa')).resolves.toMatchObject({
      cancelAt: '2026-12-27T10:00:00.000Z',
    });
    await store.applySubscription('kappa', live);
    await expect(store.getSubscription('kappa')).resolves.toMatchObject({ cancelAt: null });
  });

  it('la compra y el aviso se apuntan una vez', async () => {
    await store.recordPurchase('acme', 'cs_1', 200);
    await store.recordPurchase('acme', 'cs_1', 200);
    expect(await items('acme', 'PURCHASE#')).toHaveLength(1);
    const notice = {
      kind: 'PaymentFailed' as const,
      plan: 'pro' as const,
      attemptedAt: '2026-12-13T10:00:00.000Z',
    };
    await store.recordNotice('acme', 'evt_1', notice);
    await store.recordNotice('acme', 'evt_1', notice);
    expect(await items('acme', 'NOTICE#')).toEqual([
      expect.objectContaining({ kind: 'PaymentFailed', plan: 'pro', at: notice.attemptedAt }),
    ]);
  });

  it('los eventos de Stripe atendidos se recuerdan (con caducidad)', async () => {
    await expect(store.isEventHandled('evt_1')).resolves.toBe(false);
    await store.markEventHandled('evt_1');
    await expect(store.isEventHandled('evt_1')).resolves.toBe(true);
  });
});
