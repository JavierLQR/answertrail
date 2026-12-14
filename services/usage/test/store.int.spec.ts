// El almacén de usage contra DynamoDB de LocalStack: cada ejecución crea su tabla y la borra.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/usage/test/store.int.spec.ts
import { PLANS } from '@answertrail/contracts';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  TransactionCanceledException,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { reserveQuota } from '../src/domain/reserve';
import { createUsageStore } from '../src/store/usage-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-usage-it-${Date.now()}`;
const store = createUsageStore(doc, tableName);

/** Un almacén cuya primera transacción se cancela con TransactionConflict (dos a la vez). */
function conflictOnce() {
  let failed = false;
  const flaky = new Proxy(doc, {
    get(target, property, receiver) {
      if (property !== 'send') return Reflect.get(target, property, receiver);
      return async (command: { constructor: { name: string } }) => {
        if (!failed && command.constructor.name === 'TransactWriteCommand') {
          failed = true;
          throw new TransactionCanceledException({
            message: 'Transaction cancelled',
            $metadata: {},
            CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }],
          });
        }
        return target.send(command as never);
      };
    },
  });
  return createUsageStore(flaky, tableName);
}
const MONTH = '2026-12';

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

const ask = (companyId: string, questionnaireId: string, questions: number) => ({
  companyId,
  questionnaireId,
  questions,
  month: MONTH,
});

describe('el almacén de usage', () => {
  it('sin ficha, una empresa está en free sin créditos', async () => {
    await expect(store.getAccount('nadie')).resolves.toEqual({
      plan: 'free',
      interval: null,
      limits: PLANS.free,
      credits: 0,
      trialEndsAt: null,
    });
    await expect(store.getMonth('nadie', MONTH)).resolves.toEqual({
      questionsUsed: 0,
      tokens: 0,
      warned: false,
    });
  });

  it('reservar suma al mes; repetido no suma dos veces; sin cupo se rechaza sin tocar nada', async () => {
    await expect(reserveQuota(ask('alfa', 'q_1', 30), store)).resolves.toMatchObject({
      outcome: { status: 'reserved' },
    });
    await reserveQuota(ask('alfa', 'q_1', 30), store);
    await expect(reserveQuota(ask('alfa', 'q_2', 25), store)).resolves.toMatchObject({
      outcome: { status: 'rejected', available: 20 },
    });
    await expect(store.getMonth('alfa', MONTH)).resolves.toMatchObject({ questionsUsed: 30 });
    await expect(store.getReservation('alfa', 'q_2')).resolves.toMatchObject({
      status: 'REJECTED',
    });
  });

  it('dos a la vez con cupo para uno, de verdad en DynamoDB: uno se reserva y el otro no', async () => {
    const outcomes = await Promise.all([
      reserveQuota(ask('beta', 'q_1', 30), store),
      reserveQuota(ask('beta', 'q_2', 30), store),
      reserveQuota(ask('beta', 'q_3', 30), store),
    ]);
    const reserved = outcomes.filter(({ outcome }) => outcome.status === 'reserved');
    expect(reserved).toHaveLength(1);
    await expect(store.getMonth('beta', MONTH)).resolves.toMatchObject({ questionsUsed: 30 });
  });

  it('un plan con límites "sin límite" (null), y los créditos del paquete: una sola vez por compra', async () => {
    await store.applyPlan(
      'gamma',
      { plan: 'business', interval: 'year', limits: PLANS.business, trialEndsAt: null },
      '2026-12-13T10:00:00.000Z',
    );
    await expect(store.getAccount('gamma')).resolves.toMatchObject({
      plan: 'business',
      interval: 'year',
      limits: { questionsPerMonth: 3000, documents: null, seats: 20 },
    });
    await expect(store.addCredits('gamma', 'ev-compra-1', 200)).resolves.toBe(true);
    await expect(store.addCredits('gamma', 'ev-compra-1', 200)).resolves.toBe(false);
    await expect(store.getAccount('gamma')).resolves.toMatchObject({ credits: 200 });
    // Cambiar de plan no toca los créditos.
    await store.applyPlan(
      'gamma',
      { plan: 'pro', interval: 'month', limits: PLANS.pro, trialEndsAt: null },
      '2026-12-13T11:00:00.000Z',
    );
    await expect(store.getAccount('gamma')).resolves.toMatchObject({ plan: 'pro', credits: 200 });
    // El reintento de un cambio anterior llega tarde: no pisa.
    await expect(
      store.applyPlan(
        'gamma',
        { plan: 'enterprise', interval: 'year', limits: PLANS.enterprise, trialEndsAt: null },
        '2026-12-13T10:30:00.000Z',
      ),
    ).resolves.toBe(false);
    await expect(store.getAccount('gamma')).resolves.toMatchObject({ plan: 'pro' });
  });

  it('los créditos se gastan cuando se acaba el mes, y nunca por debajo de cero', async () => {
    await store.addCredits('delta', 'ev-compra-2', 200);
    await reserveQuota(ask('delta', 'q_1', 40), store);
    await expect(reserveQuota(ask('delta', 'q_2', 30), store)).resolves.toMatchObject({
      outcome: { status: 'reserved' },
    });
    await expect(store.getAccount('delta')).resolves.toMatchObject({ credits: 180 });
    await expect(store.getMonth('delta', MONTH)).resolves.toMatchObject({ questionsUsed: 50 });
  });

  it('el aviso del 80 %: solo con el mes en el umbral, y una vez (devuelve lo usado)', async () => {
    await expect(store.markWarned('epsilon', MONTH, 40)).resolves.toBeNull(); // mes vacío
    await reserveQuota(ask('epsilon', 'q_1', 30), store);
    await expect(store.markWarned('epsilon', MONTH, 40)).resolves.toBeNull(); // 30 < 40
    await reserveQuota(ask('epsilon', 'q_2', 15), store); // aquí lo marca la reserva
    await expect(store.getMonth('epsilon', MONTH)).resolves.toMatchObject({
      questionsUsed: 45,
      warned: true,
    });
    await expect(store.markWarned('epsilon', MONTH, 40)).resolves.toBeNull(); // ya avisado
  });

  it('tokens del mes y documentos (cada uno una vez, aunque el evento se repita)', async () => {
    await store.addTokens('zeta', MONTH, 1200);
    await store.addTokens('zeta', MONTH, 800);
    await expect(store.getMonth('zeta', MONTH)).resolves.toMatchObject({ tokens: 2000 });
    await store.addDocument('zeta', 'd_1');
    await store.addDocument('zeta', 'd_1');
    await store.addDocument('zeta', 'd_2');
    await expect(store.countDocuments('zeta')).resolves.toBe(2);
    await store.removeDocument('zeta', 'd_1');
    await expect(store.countDocuments('zeta')).resolves.toBe(1);
  });

  it('tras bajar de plan con el mes por encima del nuevo límite, los créditos siguen sirviendo', async () => {
    const pro = {
      plan: 'pro' as const,
      interval: 'month' as const,
      limits: PLANS.pro,
      trialEndsAt: null,
    };
    await store.applyPlan('rho', pro, '2026-12-13T10:00:00.000Z');
    await reserveQuota(ask('rho', 'q_1', 100), store);
    await store.applyPlan(
      'rho',
      { plan: 'free', interval: null, limits: PLANS.free, trialEndsAt: null },
      '2026-12-13T11:00:00.000Z',
    );
    await store.addCredits('rho', 'ev-compra-rho', 200);
    await expect(reserveQuota(ask('rho', 'q_2', 10), store)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 10 },
    });
    await expect(store.getAccount('rho')).resolves.toMatchObject({ plan: 'free', credits: 190 });
    await expect(store.getMonth('rho', MONTH)).resolves.toMatchObject({ questionsUsed: 100 });
  });

  it('una compra que choca con otra transacción no se pierde: se reintenta y suma una vez', async () => {
    await expect(conflictOnce().addCredits('sigma', 'ev-compra-sigma', 200)).resolves.toBe(true);
    await expect(store.addCredits('sigma', 'ev-compra-sigma', 200)).resolves.toBe(false);
    await expect(store.getAccount('sigma')).resolves.toMatchObject({ credits: 200 });
  });
});
