import { PLANS } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { billingEvents } from './events';

const free = { companyId: 'acme' };
const proTrial = {
  companyId: 'acme',
  plan: 'pro' as const,
  interval: 'month' as const,
  trialEndsAt: '2026-12-27T10:00:00.000Z',
};
const envelope = { companyId: 'acme', actorId: null, correlationId: 'plan:acme' };

describe('el relay de billing: la suscripción', () => {
  it('el cliente de Stripe recién guardado (sin plan) no es noticia', () => {
    expect(billingEvents({ kind: 'subscription', eventName: 'INSERT', new: free })).toEqual([]);
  });

  it('de free a la prueba de Pro: PlanChanged con sus límites', () => {
    expect(
      billingEvents({ kind: 'subscription', eventName: 'MODIFY', old: free, new: proTrial }),
    ).toEqual([
      {
        ...envelope,
        type: 'PlanChanged',
        data: {
          plan: 'pro',
          interval: 'month',
          limits: PLANS.pro,
          trialEndsAt: '2026-12-27T10:00:00.000Z',
        },
      },
    ]);
  });

  it('la prueba que pasa a pago (sin fecha de prueba) y la vuelta a free también lo son', () => {
    const paid = { ...proTrial, trialEndsAt: undefined };
    expect(
      billingEvents({ kind: 'subscription', eventName: 'MODIFY', old: proTrial, new: paid }),
    ).toMatchObject([{ type: 'PlanChanged', data: { plan: 'pro', trialEndsAt: null } }]);
    expect(
      billingEvents({ kind: 'subscription', eventName: 'MODIFY', old: paid, new: free }),
    ).toEqual([
      {
        ...envelope,
        type: 'PlanChanged',
        data: { plan: 'free', interval: null, limits: PLANS.free, trialEndsAt: null },
      },
    ]);
  });

  it('el mismo plan (otro estado, otro periodo, un reintento): nada', () => {
    expect(
      billingEvents({ kind: 'subscription', eventName: 'MODIFY', old: proTrial, new: proTrial }),
    ).toEqual([]);
    expect(billingEvents({ kind: 'subscription', eventName: 'REMOVE', old: proTrial })).toEqual([]);
  });
});

describe('el relay de billing: compras y avisos', () => {
  it('una compra nueva: CreditsPurchased; tocarla después, nada', () => {
    const purchase = { companyId: 'acme', purchaseId: 'cs_1', credits: 200 };
    expect(billingEvents({ kind: 'purchase', eventName: 'INSERT', new: purchase })).toEqual([
      {
        companyId: 'acme',
        actorId: null,
        correlationId: 'purchase:cs_1',
        type: 'CreditsPurchased',
        data: { credits: 200 },
      },
    ]);
    expect(billingEvents({ kind: 'purchase', eventName: 'MODIFY', new: purchase })).toEqual([]);
  });

  it('los avisos de Stripe: TrialWillEnd y PaymentFailed, una vez', () => {
    const notice = { companyId: 'acme', correlationId: 'stripe:evt_1', actorId: null };
    expect(
      billingEvents({
        kind: 'notice',
        eventName: 'INSERT',
        new: {
          companyId: 'acme',
          noticeId: 'evt_1',
          kind: 'TrialWillEnd',
          plan: 'pro',
          trialEndsAt: '2026-12-27T10:00:00.000Z',
        },
      }),
    ).toEqual([
      {
        ...notice,
        type: 'TrialWillEnd',
        data: { plan: 'pro', trialEndsAt: '2026-12-27T10:00:00.000Z' },
      },
    ]);
    const failed = {
      companyId: 'acme',
      noticeId: 'evt_1',
      kind: 'PaymentFailed' as const,
      plan: 'business' as const,
      attemptedAt: '2026-12-13T10:00:00.000Z',
    };
    expect(billingEvents({ kind: 'notice', eventName: 'INSERT', new: failed })).toEqual([
      {
        ...notice,
        type: 'PaymentFailed',
        data: { plan: 'business', attemptedAt: '2026-12-13T10:00:00.000Z' },
      },
    ]);
    expect(billingEvents({ kind: 'notice', eventName: 'REMOVE' })).toEqual([]);
  });
});
