import type { Principal } from '@answertrail/auth';
import type { OutgoingEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import {
  activeSecrets,
  checkWebhookUrl,
  deleteWebhook,
  getWebhook,
  rotateSecret,
  saveWebhook,
  type Subscription,
  type WebhookDeps,
} from './webhook';

const admin: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };
const NOW = new Date('2026-12-13T10:00:00.000Z');
const URL_A = 'https://erp.acme.com/hooks/answertrail';

function fakeWebhookDeps(options: { allowLocal?: boolean } = {}) {
  const saved = new Map<string, Subscription>();
  const published: OutgoingEvent[] = [];
  let secrets = 0;
  let now = NOW;
  const deps: WebhookDeps = {
    publish: async (event) => {
      published.push(event);
    },
    getSubscription: async (companyId) => saved.get(companyId),
    createSubscription: async (companyId, subscription) => {
      if (saved.has(companyId)) return false;
      saved.set(companyId, subscription);
      return true;
    },
    saveSubscription: async (companyId, subscription) => {
      saved.set(companyId, subscription);
    },
    deleteSubscription: async (companyId) => saved.delete(companyId),
    newSecret: () => `whsec_secreto${++secrets}AAAAAAAAAAAAAAAAAAAAAAAAAA`,
    now: () => now,
    allowLocal: options.allowLocal ?? false,
  };
  return { deps, saved, published, setNow: (date: Date) => (now = date) };
}

describe('el historial del webhook (fase 4): WebhookChanged, nunca con el secreto', () => {
  const changed = (action: string, url: string | null) => ({
    type: 'WebhookChanged',
    companyId: 'acme',
    actorId: 'u_1',
    correlationId: 'webhook:acme',
    data: { action, url },
  });

  it('guardar, rotar y quitar avisan con quién; quitar uno que no hay, o una URL que no vale, no', async () => {
    const fake = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, fake.deps);
    await saveWebhook(admin, { url: `${URL_A}/v2` }, fake.deps);
    await rotateSecret(admin, fake.deps);
    await deleteWebhook(admin, fake.deps);
    await deleteWebhook(admin, fake.deps);
    await expect(
      saveWebhook(admin, { url: 'https://127.0.0.1/hook' }, fake.deps),
    ).rejects.toMatchObject({ status: 422 });
    expect(fake.published).toEqual([
      changed('saved', URL_A),
      changed('saved', `${URL_A}/v2`),
      changed('secret-rotated', `${URL_A}/v2`),
      changed('deleted', `${URL_A}/v2`), // la que quitó
    ]);
    expect(JSON.stringify(fake.published)).not.toContain('whsec_');
  });

  it('quitar funciona aunque no se pueda leer la suscripción (SSM o KMS fallan): avisa sin la URL', async () => {
    const fake = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, fake.deps);
    fake.deps.getSubscription = async () => {
      throw new Error('KMS no contesta');
    };
    await expect(deleteWebhook(admin, fake.deps)).resolves.toBeUndefined();
    expect(fake.saved.size).toBe(0);
    expect(fake.published.at(-1)).toEqual(changed('deleted', null));
  });
});

describe('el webhook de la empresa', () => {
  it('el primer PUT guarda la URL y crea el secreto, que devuelve esta única vez', async () => {
    const { deps, saved } = fakeWebhookDeps();
    await expect(saveWebhook(admin, { url: URL_A }, deps)).resolves.toEqual({
      webhook: {
        url: URL_A,
        secretPrefix: 'whsec_secr…',
        secretCreatedAt: NOW.toISOString(),
        previousSecretExpiresAt: null,
      },
      secret: 'whsec_secreto1AAAAAAAAAAAAAAAAAAAAAAAAAA',
    });
    expect(saved.get('acme')).toEqual({
      url: URL_A,
      secrets: [
        { value: 'whsec_secreto1AAAAAAAAAAAAAAAAAAAAAAAAAA', createdAt: NOW.toISOString() },
      ],
    });
  });

  it('después, PUT solo cambia la URL: el secreto sigue y no se vuelve a enseñar', async () => {
    const { deps, saved } = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, deps);
    const changed = await saveWebhook(admin, { url: 'https://nuevo.acme.com/hook' }, deps);
    expect(changed.secret).toBeNull();
    expect(changed.webhook.url).toBe('https://nuevo.acme.com/hook');
    expect(saved.get('acme')?.secrets.map((s) => s.value)).toEqual([
      'whsec_secreto1AAAAAAAAAAAAAAAAAAAAAAAAAA',
    ]);
  });

  it('GET: null sin webhook; con él, la URL y el prefijo del secreto, nunca el secreto', async () => {
    const { deps } = fakeWebhookDeps();
    await expect(getWebhook(admin, deps)).resolves.toEqual({ webhook: null });
    await saveWebhook(admin, { url: URL_A }, deps);
    const { webhook } = await getWebhook(admin, deps);
    expect(JSON.stringify(webhook)).not.toContain('secreto1');
    expect(webhook?.secretPrefix).toBe('whsec_secr…');
  });

  it('cada empresa tiene el suyo: otra no lo ve', async () => {
    const { deps } = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, deps);
    const other: Principal = { userId: 'u_9', companyId: 'globex', role: 'admin' };
    await expect(getWebhook(other, deps)).resolves.toEqual({ webhook: null });
  });

  it('rotar: un secreto nuevo (enseñado una vez) y el anterior sigue firmando 24 horas', async () => {
    const { deps, saved, setNow } = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, deps);
    const later = new Date('2026-12-14T08:00:00.000Z');
    setNow(later);
    const rotated = await rotateSecret(admin, deps);
    expect(rotated.secret).toBe('whsec_secreto2AAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(rotated.webhook).toMatchObject({
      secretCreatedAt: later.toISOString(),
      previousSecretExpiresAt: '2026-12-15T08:00:00.000Z',
    });
    const subscription = saved.get('acme') as Subscription;
    expect(activeSecrets(subscription, later)).toEqual([
      'whsec_secreto2AAAAAAAAAAAAAAAAAAAAAAAAAA',
      'whsec_secreto1AAAAAAAAAAAAAAAAAAAAAAAAAA',
    ]);
    // Pasadas las 24 horas, solo firma el nuevo.
    const after = new Date('2026-12-15T08:00:01.000Z');
    expect(activeSecrets(subscription, after)).toEqual([
      'whsec_secreto2AAAAAAAAAAAAAAAAAAAAAAAAAA',
    ]);
    setNow(after);
    expect((await getWebhook(admin, deps)).webhook?.previousSecretExpiresAt).toBeNull();
  });

  it('dos primeros PUT a la vez: el que llega segundo no se queda con un secreto que no firma', async () => {
    const { deps, saved } = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, deps); // la otra pestaña guardó primero
    const read = deps.getSubscription;
    let stale = true;
    // Esta pestaña leyó antes de que la otra guardara: no vio ningún webhook.
    deps.getSubscription = async (companyId) => {
      if (stale) {
        stale = false;
        return undefined;
      }
      return read(companyId);
    };
    const second = await saveWebhook(admin, { url: 'https://otra.acme.com/hook' }, deps);
    expect(second.secret).toBeNull();
    expect(saved.get('acme')).toMatchObject({
      url: 'https://otra.acme.com/hook',
      secrets: [{ value: 'whsec_secreto1AAAAAAAAAAAAAAAAAAAAAAAAAA' }],
    });
  });

  it('rotar sin webhook: 404 webhook-not-found', async () => {
    await expect(rotateSecret(admin, fakeWebhookDeps().deps)).rejects.toMatchObject({
      status: 404,
      code: 'webhook-not-found',
    });
  });

  it('DELETE lo borra; repetirlo da lo mismo', async () => {
    const { deps } = fakeWebhookDeps();
    await saveWebhook(admin, { url: URL_A }, deps);
    await deleteWebhook(admin, deps);
    await deleteWebhook(admin, deps);
    await expect(getWebhook(admin, deps)).resolves.toEqual({ webhook: null });
  });

  it('una URL que apunta dentro (localhost, IPs privadas, metadatos): 422 invalid-webhook-url', async () => {
    const { deps, saved } = fakeWebhookDeps({ allowLocal: true });
    for (const url of [
      'https://localhost/hook',
      'https://api.localhost/hook',
      'https://localhost./hook',
      'https://api.localhost./hook',
      'https://127.0.0.1/hook',
      'https://127.1/hook',
      'https://2130706433/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.8/hook',
      'https://[::1]/hook',
      'https://[fd00:ec2::254]/hook',
    ]) {
      await expect(saveWebhook(admin, { url }, deps), url).rejects.toMatchObject({
        status: 422,
        code: 'invalid-webhook-url',
      });
    }
    expect(saved.size).toBe(0);
  });

  it('https siempre; http y los dominios de LocalStack, solo en dev', () => {
    const local = 'http://abc.lambda-url.us-east-1.localhost.localstack.cloud:4566/';
    expect(() => checkWebhookUrl(local, true)).not.toThrow();
    expect(() => checkWebhookUrl('https://8.8.8.8/hook', false)).not.toThrow();
    expect(() => checkWebhookUrl(URL_A, false)).not.toThrow();
    expect(() => checkWebhookUrl(local.replace('cloud:', 'cloud.:'), true)).not.toThrow();
    for (const url of [
      local,
      'http://erp.acme.com/hook',
      'https://x.localstack.cloud/hook',
      'https://x.localstack.cloud./hook',
    ]) {
      expect(() => checkWebhookUrl(url, false), url).toThrow(
        expect.objectContaining({ status: 422, code: 'invalid-webhook-url' }),
      );
    }
  });
});
