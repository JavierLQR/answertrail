// Los planes y su uso (fase 3): una sola tabla de límites para todos los servicios. En el código,
// "sin límite" es null.
import { z } from 'zod';

export const Plan = z.enum(['free', 'pro', 'business', 'enterprise']);
export type Plan = z.infer<typeof Plan>;

export const Interval = z.enum(['month', 'year']);
export type Interval = z.infer<typeof Interval>;

export const PlanLimits = z.object({
  questionsPerMonth: z.number().int().positive(),
  documents: z.number().int().positive().nullable(),
  seats: z.number().int().positive().nullable(),
});
export type PlanLimits = z.infer<typeof PlanLimits>;

/** Los límites de cada plan (diseño · Planes y cobros). Sin suscripción, una empresa está en free. */
export const PLANS: Record<Plan, PlanLimits> = {
  free: { questionsPerMonth: 50, documents: 5, seats: 1 },
  pro: { questionsPerMonth: 500, documents: 50, seats: 5 },
  business: { questionsPerMonth: 3000, documents: null, seats: 20 },
  enterprise: { questionsPerMonth: 10_000, documents: null, seats: null },
};

/** El paquete extra: 200 preguntas más, de pago único, que no caducan. */
export const PACK_CREDITS = 200;

/** La prueba de Pro: 14 días, sin tarjeta. */
export const TRIAL_DAYS = 14;

/** Los precios de mentira (USD), para enseñarlos; los de verdad están en Stripe (modo test). */
export const PRICES = {
  pro: { month: 29, year: 290 },
  business: { month: 99, year: 990 },
  enterprise: { month: 299, year: 2990 },
  pack: 10,
} as const;

/** GET /usage: el plan, sus límites y lo usado este mes (UTC), con el coste estimado de la IA. */
export const UsageView = z.object({
  plan: Plan,
  limits: PlanLimits,
  month: z.string().regex(/^\d{4}-\d{2}$/),
  questionsUsed: z.number().int().nonnegative(),
  credits: z.number().int().nonnegative(),
  documents: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
});
export type UsageView = z.infer<typeof UsageView>;

export const SubscriptionStatus = z.enum(['none', 'trialing', 'active', 'past_due', 'canceled']);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

/** GET /billing: la suscripción de la empresa; `configured` false si no hay claves de Stripe. */
export const BillingView = z.object({
  configured: z.boolean(),
  plan: Plan,
  interval: Interval.nullable(),
  status: SubscriptionStatus,
  trialEndsAt: z.iso.datetime().nullable(),
  currentPeriodEnd: z.iso.datetime().nullable(),
  /** Cancelada desde el portal: sigue en marcha hasta esta fecha. */
  cancelAt: z.iso.datetime().nullable(),
});
export type BillingView = z.infer<typeof BillingView>;

/** POST /billing/checkout: un plan de pago y su periodo. */
export const CheckoutBody = z.object({ plan: Plan.exclude(['free']), interval: Interval });
export type CheckoutBody = z.infer<typeof CheckoutBody>;

/** La página de Stripe (Checkout o el portal) a la que se lleva al admin. */
export const StripeRedirect = z.object({ url: z.url() });
export type StripeRedirect = z.infer<typeof StripeRedirect>;
