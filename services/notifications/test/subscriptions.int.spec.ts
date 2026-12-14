// El almacén de suscripciones contra el SSM de LocalStack, con un prefijo propio de cada ejecución.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/notifications/test/subscriptions.int.spec.ts
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { afterAll, describe, expect, it } from 'vitest';

import { createSubscriptions } from '../src/store/subscriptions';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const ssm = new SSMClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const prefix = `/answertrail/it-${Date.now()}/webhooks/`;
const store = createSubscriptions(ssm, prefix);
const subscription = {
  url: 'https://erp.acme.com/hook',
  secrets: [{ value: 'whsec_c2VjcmV0bw==', createdAt: '2026-12-13T10:00:00.000Z' }],
};

afterAll(async () => {
  await store.deleteSubscription('acme');
});

describe('las suscripciones en SSM', () => {
  it('se guarda cifrada (SecureString) en <prefijo><empresa>, y se lee igual', async () => {
    await expect(store.getSubscription('acme')).resolves.toBeUndefined();
    await store.saveSubscription('acme', subscription);
    await expect(store.getSubscription('acme')).resolves.toEqual(subscription);
    const raw = await ssm.send(new GetParameterCommand({ Name: `${prefix}acme` }));
    expect(raw.Parameter?.Type).toBe('SecureString');
    await expect(store.getSubscription('globex')).resolves.toBeUndefined();
  });

  it('crear no pisa: si ya hay una (otra pestaña la creó antes), false y queda la primera', async () => {
    await store.deleteSubscription('acme');
    await expect(store.createSubscription('acme', subscription)).resolves.toBe(true);
    const other = {
      ...subscription,
      secrets: [{ ...subscription.secrets[0]!, value: 'whsec_b3Rybw==' }],
    };
    await expect(store.createSubscription('acme', other)).resolves.toBe(false);
    await expect(store.getSubscription('acme')).resolves.toEqual(subscription);
  });

  it('guardar otra vez la cambia; borrar dos veces da lo mismo', async () => {
    await store.saveSubscription('acme', { ...subscription, url: 'https://nuevo.acme.com/hook' });
    await expect(store.getSubscription('acme')).resolves.toMatchObject({
      url: 'https://nuevo.acme.com/hook',
    });
    // true si había una que borrar: el historial cuenta solo esa.
    await expect(store.deleteSubscription('acme')).resolves.toBe(true);
    await expect(store.deleteSubscription('acme')).resolves.toBe(false);
    await expect(store.getSubscription('acme')).resolves.toBeUndefined();
  });
});
