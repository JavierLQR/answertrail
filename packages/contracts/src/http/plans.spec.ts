import { describe, expect, it } from 'vitest';

import { CheckoutBody, PACK_CREDITS, Plan, PLANS, TRIAL_DAYS, UsageView } from './plans';

describe('los planes', () => {
  it('la tabla de límites del diseño; null es "sin límite"', () => {
    expect(Plan.options).toEqual(['free', 'pro', 'business', 'enterprise']);
    expect(PLANS).toEqual({
      free: { questionsPerMonth: 50, documents: 5, seats: 1 },
      pro: { questionsPerMonth: 500, documents: 50, seats: 5 },
      business: { questionsPerMonth: 3000, documents: null, seats: 20 },
      enterprise: { questionsPerMonth: 10_000, documents: null, seats: null },
    });
    expect(PACK_CREDITS).toBe(200);
    expect(TRIAL_DAYS).toBe(14);
  });

  it('CheckoutBody: un plan de pago y su periodo (free no se compra)', () => {
    expect(CheckoutBody.parse({ plan: 'pro', interval: 'year' })).toEqual({
      plan: 'pro',
      interval: 'year',
    });
    expect(CheckoutBody.safeParse({ plan: 'free', interval: 'month' }).success).toBe(false);
    expect(CheckoutBody.safeParse({ plan: 'pro', interval: 'week' }).success).toBe(false);
  });

  it('UsageView: el uso del mes con sus límites y el coste estimado', () => {
    const usage = {
      plan: 'pro',
      limits: PLANS.pro,
      month: '2026-12',
      questionsUsed: 120,
      credits: 200,
      documents: 7,
      tokens: 48_000,
      estimatedCostUsd: 0.0192,
    };
    expect(UsageView.parse(usage)).toEqual(usage);
    expect(UsageView.safeParse({ ...usage, month: '12-2026' }).success).toBe(false);
  });
});
