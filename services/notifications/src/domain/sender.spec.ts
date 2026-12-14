import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import {
  type DeliveryRecord,
  getDeliveries,
  MAX_ATTEMPTS,
  type PostResult,
  type SenderDeps,
  sendWebhook,
} from './sender';
import { signatureHeader } from './signature';
import type { Subscription } from './webhook';

const NOW = new Date('2026-12-13T10:00:00.000Z');
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

const approved: ReceivedEvent<'QuestionnaireApproved'> = {
  type: 'QuestionnaireApproved',
  eventId: 'ev_01',
  occurredAt: '2026-12-13T09:59:58.000Z',
  companyId: 'acme',
  actorId: 'u_1',
  correlationId: 'c-1',
  version: 1,
  data: { questionnaireId: QNR },
};

type Sent = { url: string; headers: Record<string, string>; body: string };

function fakeSender(options: { subscription?: Subscription; answer?: PostResult } = {}) {
  const sent: Sent[] = [];
  const saved: Omit<DeliveryRecord, 'deliveryId'>[] = [];
  const deps: SenderDeps = {
    getSubscription: async (companyId) => (companyId === 'acme' ? options.subscription : undefined),
    post: async (url, headers, body) => {
      sent.push({ url, headers, body });
      return options.answer ?? { status: 200, error: null, durationMs: 12 };
    },
    saveDelivery: async (record) => {
      saved.push(record);
    },
    listDeliveries: async () => [],
    now: () => NOW,
  };
  return { deps, sent, saved };
}

function attempt(receiveCount = 1) {
  const waits: number[] = [];
  return { delivery: { receiveCount, retryIn: async (s: number) => void waits.push(s) }, waits };
}

const subscription: Subscription = {
  url: 'https://erp.acme.com/hook',
  secrets: [{ value: SECRET, createdAt: '2026-12-01T00:00:00.000Z' }],
};

describe('el envío del webhook', () => {
  it('aprobado: POST firmado a la URL de su empresa, con el eventId como webhook-id, y se apunta', async () => {
    const { deps, sent, saved } = fakeSender({ subscription });
    const { delivery } = attempt();
    await expect(sendWebhook(approved, delivery, deps)).resolves.toBe('delivered');

    const [request] = sent;
    const body = JSON.stringify({
      type: 'QuestionnaireApproved',
      id: 'ev_01',
      occurredAt: '2026-12-13T09:59:58.000Z',
      data: { questionnaireId: QNR },
    });
    const timestamp = NOW.getTime() / 1000;
    expect(request).toEqual({
      url: 'https://erp.acme.com/hook',
      body,
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'ev_01',
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signatureHeader([SECRET], 'ev_01', timestamp, body),
        'webhook-event': 'QuestionnaireApproved',
      },
    });
    expect(saved).toEqual([
      {
        companyId: 'acme',
        eventType: 'QuestionnaireApproved',
        questionnaireId: QNR,
        webhookId: 'ev_01',
        attempt: 1,
        status: 200,
        durationMs: 12,
        error: null,
        url: 'https://erp.acme.com/hook',
        createdAt: NOW.toISOString(),
        expiresAt: NOW.getTime() / 1000 + 30 * 24 * 3600,
      },
    ]);
  });

  it('el cuerpo es el contrato con la empresa (ADR 0011): solo el questionnaireId, aunque el evento traiga más', async () => {
    const { deps, sent } = fakeSender({ subscription });
    const withFileName = {
      ...approved,
      data: { questionnaireId: QNR, fileName: 'seguridad.xlsx' },
    };
    await sendWebhook(withFileName, attempt().delivery, deps);
    expect(JSON.parse(sent[0]!.body).data).toEqual({ questionnaireId: QNR });
  });

  it('una empresa sin webhook: no se envía ni se apunta nada', async () => {
    const { deps, sent, saved } = fakeSender();
    await expect(sendWebhook(approved, attempt().delivery, deps)).resolves.toBe('no-webhook');
    expect(sent).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('rotando el secreto: el aviso lleva las dos firmas (la nueva primero)', async () => {
    const NEW = 'whsec_bnVldm8tc2VjcmV0by1kZS1wcnVlYmE=';
    const rotating: Subscription = {
      url: subscription.url,
      secrets: [
        { value: NEW, createdAt: '2026-12-13T08:00:00.000Z' },
        {
          value: SECRET,
          createdAt: '2026-12-01T00:00:00.000Z',
          expiresAt: '2026-12-14T08:00:00.000Z',
        },
      ],
    };
    const { deps, sent } = fakeSender({ subscription: rotating });
    await sendWebhook(approved, attempt().delivery, deps);
    const { headers, body } = sent[0] as Sent;
    const timestamp = Number(headers['webhook-timestamp']);
    expect(headers['webhook-signature']).toBe(
      signatureHeader([NEW, SECRET], 'ev_01', timestamp, body),
    );
    expect(headers['webhook-signature']?.split(' ')).toHaveLength(2);
  });

  it('un 500: se apunta el intento y el aviso espera 30 s; el tercero, 2 minutos', async () => {
    const { deps, saved } = fakeSender({
      subscription,
      answer: { status: 500, error: null, durationMs: 40 },
    });
    const first = attempt(1);
    await expect(sendWebhook(approved, first.delivery, deps)).rejects.toMatchObject({
      name: 'WebhookNotDelivered',
      retryInSeconds: 30,
    });
    expect(first.waits).toEqual([30]);
    const third = attempt(3);
    await expect(sendWebhook(approved, third.delivery, deps)).rejects.toMatchObject({
      retryInSeconds: 120,
    });
    expect(saved.map((d) => [d.attempt, d.status])).toEqual([
      [1, 500],
      [3, 500],
    ]);
  });

  it('un fallo de red (timeout, dirección bloqueada) también cuenta: se apunta con su error', async () => {
    const { deps, saved } = fakeSender({
      subscription,
      answer: { status: null, error: 'blocked-address', durationMs: 0 },
    });
    await expect(sendWebhook(approved, attempt().delivery, deps)).rejects.toThrow();
    expect(saved[0]).toMatchObject({ status: null, error: 'blocked-address' });
  });

  it('el último intento fallido no espera: SQS lo pasa a la DLQ (y salta su alarma)', async () => {
    const { deps } = fakeSender({
      subscription,
      answer: { status: 503, error: null, durationMs: 5 },
    });
    const last = attempt(MAX_ATTEMPTS);
    await expect(sendWebhook(approved, last.delivery, deps)).rejects.toMatchObject({
      retryInSeconds: 0,
    });
    expect(last.waits).toEqual([0]);
    expect(MAX_ATTEMPTS).toBe(10);
  });
});

describe('GET /webhook/deliveries', () => {
  it('las últimas entregas de su empresa, como vistas', async () => {
    const { deps } = fakeSender();
    const record: DeliveryRecord = {
      companyId: 'acme',
      deliveryId: 'dl_1',
      eventType: 'QuestionnaireApproved',
      questionnaireId: QNR,
      webhookId: 'ev_01',
      attempt: 2,
      status: null,
      durationMs: 5000,
      error: 'timeout',
      url: 'https://erp.acme.com/hook',
      createdAt: NOW.toISOString(),
      expiresAt: 1,
    };
    deps.listDeliveries = async (companyId) => (companyId === 'acme' ? [record] : []);
    const view = {
      deliveryId: 'dl_1',
      eventType: 'QuestionnaireApproved',
      questionnaireId: QNR,
      webhookId: 'ev_01',
      attempt: 2,
      status: null,
      durationMs: 5000,
      error: 'timeout',
      url: 'https://erp.acme.com/hook',
      createdAt: NOW.toISOString(),
    };
    await expect(
      getDeliveries({ userId: 'u_1', companyId: 'acme', role: 'admin' }, deps),
    ).resolves.toEqual({ items: [view] });
    await expect(
      getDeliveries({ userId: 'u_9', companyId: 'globex', role: 'admin' }, deps),
    ).resolves.toEqual({ items: [] });
  });
});
