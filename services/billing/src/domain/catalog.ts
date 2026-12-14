// Los productos y precios de Stripe (modo test), a partir de los precios de los contratos. Los crea
// scripts/stripe-setup.sh y el checkout los pide por su lookup_key (pro_month, pack_200…), así
// ningún id de Stripe vive en el código ni en la configuración.
import { type Interval, type Plan, PRICES } from '@answertrail/contracts';

type PaidPlan = Exclude<Plan, 'free'>;

export const PACK_KEY = 'pack_200';

export const lookupKey = (plan: PaidPlan, interval: Interval) => `${plan}_${interval}`;

export type CatalogPrice = {
  lookupKey: string;
  product: string;
  name: string;
  /** En centavos de dólar. */
  amount: number;
  /** null: pago único (el paquete). */
  interval: Interval | null;
};

const NAMES: Record<PaidPlan, string> = {
  pro: 'AnswerTrail Pro',
  business: 'AnswerTrail Business',
  enterprise: 'AnswerTrail Enterprise',
};

export const CATALOG: CatalogPrice[] = [
  ...(['pro', 'business', 'enterprise'] as const).flatMap((plan) =>
    (['month', 'year'] as const).map((interval) => ({
      lookupKey: lookupKey(plan, interval),
      product: `answertrail_${plan}`,
      name: NAMES[plan],
      amount: PRICES[plan][interval] * 100,
      interval,
    })),
  ),
  {
    lookupKey: PACK_KEY,
    product: 'answertrail_pack',
    name: 'AnswerTrail: 200 preguntas más',
    amount: PRICES.pack * 100,
    interval: null,
  },
];
