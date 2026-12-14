import { PRICES } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { CATALOG, lookupKey, PACK_KEY } from './catalog';

describe('el catálogo de Stripe (lo crea stripe-setup.sh, lo pide el checkout)', () => {
  it('cada plan de pago, mensual y anual, y el paquete, con sus precios en centavos', () => {
    expect(CATALOG).toEqual([
      {
        lookupKey: 'pro_month',
        product: 'answertrail_pro',
        name: 'AnswerTrail Pro',
        amount: 2900,
        interval: 'month',
      },
      {
        lookupKey: 'pro_year',
        product: 'answertrail_pro',
        name: 'AnswerTrail Pro',
        amount: 29000,
        interval: 'year',
      },
      {
        lookupKey: 'business_month',
        product: 'answertrail_business',
        name: 'AnswerTrail Business',
        amount: 9900,
        interval: 'month',
      },
      {
        lookupKey: 'business_year',
        product: 'answertrail_business',
        name: 'AnswerTrail Business',
        amount: 99000,
        interval: 'year',
      },
      {
        lookupKey: 'enterprise_month',
        product: 'answertrail_enterprise',
        name: 'AnswerTrail Enterprise',
        amount: 29900,
        interval: 'month',
      },
      {
        lookupKey: 'enterprise_year',
        product: 'answertrail_enterprise',
        name: 'AnswerTrail Enterprise',
        amount: 299000,
        interval: 'year',
      },
      {
        lookupKey: 'pack_200',
        product: 'answertrail_pack',
        name: 'AnswerTrail: 200 preguntas más',
        amount: 1000,
        interval: null,
      },
    ]);
    expect(CATALOG.find((price) => price.lookupKey === PACK_KEY)?.amount).toBe(PRICES.pack * 100);
  });

  it('las claves que pide el checkout están todas en el catálogo', () => {
    const keys = new Set(CATALOG.map((price) => price.lookupKey));
    for (const plan of ['pro', 'business', 'enterprise'] as const) {
      for (const interval of ['month', 'year'] as const) {
        expect(keys).toContain(lookupKey(plan, interval));
      }
    }
  });
});
