import { type EventType, PLANS, type ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { handleUsageEvent, monthOf } from './consumer';
import { fakeUsageDeps } from './fake-deps';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

function event<T extends EventType>(
  type: T,
  data: ReceivedEvent<T>['data'],
  eventId = `ev-${type}`,
) {
  return {
    type,
    eventId,
    occurredAt: '2026-12-13T10:00:00.000Z',
    companyId: 'acme',
    actorId: 'u_ana',
    correlationId: 'c-saga',
    version: 1 as const,
    data,
  } as ReceivedEvent<T>;
}
const submitted = (questions: number, questionnaireId = QNR) =>
  event('QuestionnaireSubmitted', { questionnaireId, questions }, `ev-sub-${questionnaireId}`);

describe('el consumer de usage', () => {
  it('con cupo: QuotaReserved con el mismo correlationId y actor de la saga', async () => {
    const { deps } = fakeUsageDeps();
    await expect(handleUsageEvent(submitted(30), deps)).resolves.toEqual({
      outcome: 'reserved',
      publish: [
        {
          type: 'QuotaReserved',
          companyId: 'acme',
          actorId: 'u_ana',
          correlationId: 'c-saga',
          data: { questionnaireId: QNR, questions: 30 },
        },
      ],
    });
  });

  it('sin cupo: QuotaRejected con cuántas quedaban', async () => {
    const { deps } = fakeUsageDeps();
    const { publish } = await handleUsageEvent(submitted(60), deps);
    expect(publish).toEqual([
      expect.objectContaining({
        type: 'QuotaRejected',
        data: { questionnaireId: QNR, questions: 60, available: 50 },
      }),
    ]);
  });

  it('al cruzar el 80 %: también QuotaWarning; repetido, vuelve a publicar la reserva y no el aviso', async () => {
    const fake = fakeUsageDeps();
    const first = await handleUsageEvent(submitted(45), fake.deps);
    expect(first.publish.map((e) => e.type)).toEqual(['QuotaReserved', 'QuotaWarning']);
    expect(first.publish[1]?.data).toEqual({ used: 45, limit: 50 });
    const again = await handleUsageEvent(submitted(45), fake.deps);
    expect(again.publish.map((e) => e.type)).toEqual(['QuotaReserved']);
    expect(fake.month('acme', '2026-12').questionsUsed).toBe(45);
  });

  it('los tokens de cada respuesta suman en el mes del evento', async () => {
    const fake = fakeUsageDeps();
    const answered = event('QuestionAnswered', {
      questionnaireId: QNR,
      questionId: '0001',
      status: 'ANSWERED',
      answer: 'Sí',
      citations: [],
      tokens: 1200,
    });
    await handleUsageEvent(answered, fake.deps);
    expect(fake.month('acme', '2026-12').tokens).toBe(1200);
  });

  it('los documentos: indexado suma, borrado resta, y repetido no cuenta dos veces', async () => {
    const fake = fakeUsageDeps();
    const indexed = event('DocumentIndexed', { documentId: DOC, chunks: 3 });
    await handleUsageEvent(indexed, fake.deps);
    await handleUsageEvent(indexed, fake.deps);
    await expect(fake.deps.countDocuments('acme')).resolves.toBe(1);
    await handleUsageEvent(event('DocumentDeleted', { documentId: DOC }), fake.deps);
    await expect(fake.deps.countDocuments('acme')).resolves.toBe(0);
  });

  it('PlanChanged cambia el plan; CreditsPurchased suma una vez aunque llegue repetido', async () => {
    const fake = fakeUsageDeps();
    await handleUsageEvent(
      event('PlanChanged', {
        plan: 'pro',
        interval: 'month',
        limits: PLANS.pro,
        trialEndsAt: null,
      }),
      fake.deps,
    );
    expect(fake.account('acme')).toMatchObject({ plan: 'pro', limits: PLANS.pro });
    const bought = event('CreditsPurchased', { credits: 200 }, 'ev-compra');
    await handleUsageEvent(bought, fake.deps);
    await handleUsageEvent(bought, fake.deps);
    expect(fake.account('acme').credits).toBe(200);
  });

  it('un PlanChanged que llega tarde (más viejo que el último aplicado) no pisa el plan', async () => {
    const fake = fakeUsageDeps();
    const changed = (plan: 'pro' | 'business', occurredAt: string) => ({
      ...event(
        'PlanChanged',
        { plan, interval: 'month', limits: PLANS[plan], trialEndsAt: null },
        `ev-${plan}`,
      ),
      occurredAt,
    });
    await handleUsageEvent(changed('business', '2026-12-13T11:00:00.000Z'), fake.deps);
    await expect(
      handleUsageEvent(changed('pro', '2026-12-13T10:00:00.000Z'), fake.deps),
    ).resolves.toMatchObject({ outcome: 'stale' });
    expect(fake.account('acme')).toMatchObject({ plan: 'business', limits: PLANS.business });
  });

  it('en el último intento, si reservar sigue fallando, contesta "sin cupo" para poder reintentar', async () => {
    const fake = fakeUsageDeps();
    fake.deps.getAccount = async () => {
      throw new Error('DynamoDB no contesta');
    };
    const submitted = event('QuestionnaireSubmitted', { questionnaireId: 'q_1', questions: 12 });
    await expect(handleUsageEvent(submitted, fake.deps)).rejects.toThrow('DynamoDB no contesta');
    await expect(handleUsageEvent(submitted, fake.deps, { lastAttempt: true })).resolves.toEqual({
      outcome: 'gave-up',
      publish: [
        {
          companyId: 'acme',
          actorId: 'u_ana',
          correlationId: 'c-saga',
          type: 'QuotaRejected',
          data: { questionnaireId: 'q_1', questions: 12, available: 0 },
        },
      ],
    });
  });

  it('el mes es el natural en UTC', () => {
    expect(monthOf('2026-12-31T23:59:59.000Z')).toBe('2026-12');
    expect(monthOf('2027-01-01T00:00:00.000Z')).toBe('2027-01');
  });
});
