import { describe, expect, it } from 'vitest';

import { toBillingChange } from './billing-store';

// Las imágenes llegan del stream tal como están en la tabla (con PK, SK y type).
describe('los cambios del stream de billing', () => {
  it('la suscripción, leída con su esquema (lo que falta, no está)', () => {
    expect(
      toBillingChange({
        eventName: 'MODIFY',
        oldImage: {
          PK: 'COMPANY#acme',
          SK: 'SUBSCRIPTION',
          type: 'subscription',
          customerId: 'cus_1',
        },
        newImage: {
          PK: 'COMPANY#acme',
          SK: 'SUBSCRIPTION',
          type: 'subscription',
          customerId: 'cus_1',
          plan: 'pro',
          interval: 'month',
          status: 'trialing',
        },
      }),
    ).toEqual({
      kind: 'subscription',
      eventName: 'MODIFY',
      old: { companyId: 'acme', customerId: 'cus_1' },
      new: {
        companyId: 'acme',
        customerId: 'cus_1',
        plan: 'pro',
        interval: 'month',
        status: 'trialing',
      },
    });
  });

  it('la compra y los avisos (la fecha vuelve a su nombre)', () => {
    expect(
      toBillingChange({
        eventName: 'INSERT',
        newImage: { PK: 'COMPANY#acme', SK: 'PURCHASE#cs_1', type: 'purchase', credits: 200 },
      }),
    ).toEqual({
      kind: 'purchase',
      eventName: 'INSERT',
      new: { companyId: 'acme', purchaseId: 'cs_1', credits: 200 },
    });
    const notice = (kind: string) =>
      toBillingChange({
        eventName: 'INSERT',
        newImage: {
          PK: 'COMPANY#acme',
          SK: 'NOTICE#evt_1',
          type: 'notice',
          kind,
          plan: 'pro',
          at: '2026-12-27T10:00:00.000Z',
        },
      });
    expect(notice('TrialWillEnd')).toEqual({
      kind: 'notice',
      eventName: 'INSERT',
      new: {
        companyId: 'acme',
        noticeId: 'evt_1',
        kind: 'TrialWillEnd',
        plan: 'pro',
        trialEndsAt: '2026-12-27T10:00:00.000Z',
      },
    });
    expect(notice('PaymentFailed')).toMatchObject({
      new: { kind: 'PaymentFailed', attemptedAt: '2026-12-27T10:00:00.000Z' },
    });
  });

  it('el cliente y los eventos atendidos no son noticia', () => {
    expect(
      toBillingChange({
        eventName: 'INSERT',
        newImage: { PK: 'CUSTOMER#cus_1', SK: 'CUSTOMER', type: 'customer', companyId: 'acme' },
      }),
    ).toBeUndefined();
  });
});
