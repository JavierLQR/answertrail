import { PLANS } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeUsageDeps } from './fake-deps';
import { reserveQuota } from './reserve';

const MONTH = '2026-12';
const ask = (questionnaireId: string, questions: number) => ({
  companyId: 'acme',
  questionnaireId,
  questions,
  month: MONTH,
});

describe('la reserva del cupo', () => {
  it('sin plan es free: 50 al mes; con cupo se reserva y cuenta en el mes', async () => {
    const fake = fakeUsageDeps();
    await expect(reserveQuota(ask('q_1', 30), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 30 },
    });
    expect(fake.month('acme', MONTH).questionsUsed).toBe(30);
  });

  it('sin cupo para todas: se rechaza entero (nunca a medias) y dice cuántas quedaban', async () => {
    const fake = fakeUsageDeps();
    await reserveQuota(ask('q_1', 30), fake.deps);
    await expect(reserveQuota(ask('q_2', 25), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'rejected', questions: 25, available: 20 },
    });
    expect(fake.month('acme', MONTH).questionsUsed).toBe(30);
  });

  it('primero el mes y después los créditos del paquete', async () => {
    const fake = fakeUsageDeps({ credits: 200 });
    await reserveQuota(ask('q_1', 40), fake.deps);
    await expect(reserveQuota(ask('q_2', 30), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 30 },
    });
    expect(fake.month('acme', MONTH).questionsUsed).toBe(50);
    expect(fake.account('acme').credits).toBe(180); // 10 del mes y 20 de los créditos
  });

  it('un QuestionnaireSubmitted repetido no reserva dos veces', async () => {
    const fake = fakeUsageDeps();
    await reserveQuota(ask('q_1', 30), fake.deps);
    await expect(reserveQuota(ask('q_1', 30), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 30 },
    });
    expect(fake.month('acme', MONTH).questionsUsed).toBe(30);
  });

  it('uno rechazado se puede volver a pedir (tras comprar el paquete) y entonces se reserva', async () => {
    const fake = fakeUsageDeps();
    await reserveQuota(ask('q_1', 45), fake.deps);
    await expect(reserveQuota(ask('q_2', 10), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'rejected' },
    });
    fake.account('acme').credits = 200;
    await expect(reserveQuota(ask('q_2', 10), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved' },
    });
  });

  it('dos a la vez con cupo para uno: uno se reserva y el otro se rechaza (nunca se pasa)', async () => {
    const fake = fakeUsageDeps();
    const [a, b] = await Promise.all([
      reserveQuota(ask('q_1', 30), fake.deps),
      reserveQuota(ask('q_2', 30), fake.deps),
    ]);
    const statuses = [a.outcome.status, b.outcome.status].sort();
    expect(statuses).toEqual(['rejected', 'reserved']);
    expect(fake.month('acme', MONTH).questionsUsed).toBe(30);
  });

  it('el aviso del 80 %: una sola vez al mes, al cruzarlo', async () => {
    const fake = fakeUsageDeps({ plan: 'pro' });
    const limit = PLANS.pro.questionsPerMonth;
    await expect(reserveQuota(ask('q_1', 390), fake.deps)).resolves.toMatchObject({
      warning: undefined,
    });
    await expect(reserveQuota(ask('q_2', 20), fake.deps)).resolves.toMatchObject({
      warning: { used: 410, limit },
    });
    await expect(reserveQuota(ask('q_3', 20), fake.deps)).resolves.toMatchObject({
      warning: undefined,
    });
  });

  it('el plan Enterprise: 10.000 al mes', async () => {
    const fake = fakeUsageDeps({ plan: 'enterprise' });
    await expect(reserveQuota(ask('q_1', 9_000), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved' },
    });
  });

  it('tras bajar de plan con el mes por encima del nuevo límite, los créditos siguen sirviendo', async () => {
    const fake = fakeUsageDeps({ plan: 'pro' });
    await reserveQuota(ask('q_1', 100), fake.deps);
    // La prueba de Pro acaba sin tarjeta: Free (50), con 100 ya usadas este mes.
    await fake.deps.applyPlan(
      'acme',
      { plan: 'free', interval: null, limits: PLANS.free, trialEndsAt: null },
      '2026-12-13T11:00:00.000Z',
    );
    await fake.deps.addCredits('acme', 'ev-compra', 200);
    await expect(reserveQuota(ask('q_2', 10), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 10 },
    });
    expect(fake.account('acme').credits).toBe(190);
    expect(fake.month('acme', MONTH).questionsUsed).toBe(100); // lo usado sigue contando
  });

  it('dos reservas a la vez que cruzan juntas el 80 %: el aviso sale una vez', async () => {
    const fake = fakeUsageDeps();
    await reserveQuota(ask('q_0', 30), fake.deps); // free: 50; el aviso, en 40
    const results = await Promise.all([
      reserveQuota(ask('q_1', 5), fake.deps),
      reserveQuota(ask('q_2', 8), fake.deps),
    ]);
    expect(fake.month('acme', MONTH).questionsUsed).toBe(43);
    expect(results.filter((result) => result.warning)).toHaveLength(1);
  });

  it('un rechazo que llega tarde, cuando otra entrega ya lo reservó: contesta reservado', async () => {
    const fake = fakeUsageDeps();
    // Mientras esta entrega decide rechazar, otra (con los créditos recién comprados) lo reserva.
    const recordRejection = fake.deps.recordRejection;
    fake.deps.recordRejection = async (input) => {
      fake.reservations.set(`acme#${input.questionnaireId}`, {
        status: 'RESERVED',
        questions: input.questions,
        month: MONTH,
        fromMonth: 0,
        fromCredits: input.questions,
      });
      return recordRejection(input);
    };
    await expect(reserveQuota(ask('q_1', 60), fake.deps)).resolves.toMatchObject({
      outcome: { status: 'reserved', questions: 60 },
    });
  });
});
