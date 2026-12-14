// Solo para tests: unas BillingDeps en memoria, con las mismas condiciones que la tabla, y un Stripe
// de mentira que firma de verdad: verifyEvent es el de src/stripe.ts, con el SDK.
import Stripe from 'stripe';

import { createStripeApi } from '../stripe';
import {
  type BillingDeps,
  LIVE_STATUSES,
  type Notice,
  type StripeApi,
  type Subscription,
} from './types';

const WEBHOOK_SECRET = 'whsec_de_mentira';
const sdk = new Stripe('sk_test_de_mentira');

const FREE: Subscription = {
  plan: 'free',
  interval: null,
  status: 'none',
  trialEndsAt: null,
  currentPeriodEnd: null,
  cancelAt: null,
  customerId: null,
  subscriptionId: null,
  trialUsed: false,
};

const ALL_PRICES = ['pro', 'business', 'enterprise']
  .flatMap((plan) => [`${plan}_month`, `${plan}_year`])
  .concat('pack_200');

export function fakeBillingDeps(options: { configured?: boolean; prices?: string[] } = {}) {
  const subscriptions = new Map<string, Subscription>();
  const customers = new Map<string, string>();
  const purchases = new Map<string, { companyId: string; credits: number }>();
  const notices = new Map<string, { companyId: string } & Notice>();
  const handled = new Set<string>();

  // Lo que hay "en Stripe" y lo que se le pidió.
  const inStripe = new Map<string, Stripe.Subscription>();
  const calls = {
    customers: [] as string[],
    checkouts: [] as Stripe.Checkout.SessionCreateParams[],
    portals: [] as string[],
    fetched: [] as string[],
  };
  const prices = new Set(options.prices ?? ALL_PRICES);

  const stripe: StripeApi = {
    verifyEvent: createStripeApi({ secretKey: 'sk_test_de_mentira', webhookSecret: WEBHOOK_SECRET })
      .verifyEvent,
    createCustomer: async (companyId) => {
      calls.customers.push(companyId);
      return `cus_${calls.customers.length}`;
    },
    priceId: async (key) => (prices.has(key) ? `price_${key}` : null),
    checkoutUrl: async (params) => {
      calls.checkouts.push(params);
      return `https://checkout.stripe.test/c/${calls.checkouts.length}`;
    },
    portalUrl: async (customerId) => {
      calls.portals.push(customerId);
      return `https://billing.stripe.test/p/${customerId}`;
    },
    getSubscription: async (id) => {
      calls.fetched.push(id);
      const found = inStripe.get(id);
      if (!found) throw new Error(`No such subscription: '${id}'`);
      return found;
    },
  };

  const current = (companyId: string) => subscriptions.get(companyId) ?? { ...FREE };

  const deps: BillingDeps = {
    getSubscription: async (companyId) => ({ ...current(companyId) }),
    saveCustomer: async (companyId, customerId) => {
      customers.set(customerId, companyId);
      const subscription = current(companyId);
      if (subscription.customerId) return subscription.customerId;
      subscriptions.set(companyId, { ...subscription, customerId });
      return customerId;
    },
    findCompany: async (customerId) => customers.get(customerId) ?? null,
    applySubscription: async (companyId, state) => {
      const subscription = current(companyId);
      const theirs =
        subscription.subscriptionId === null ||
        subscription.subscriptionId === state.subscriptionId;
      if (!LIVE_STATUSES.has(state.status) && !theirs) return false;
      subscriptions.set(companyId, {
        ...subscription,
        ...state,
        trialUsed: subscription.trialUsed || state.trialUsed,
      });
      return true;
    },
    recordPurchase: async (companyId, purchaseId, credits) => {
      if (!purchases.has(purchaseId)) purchases.set(purchaseId, { companyId, credits });
    },
    recordNotice: async (companyId, noticeId, notice) => {
      if (!notices.has(noticeId)) notices.set(noticeId, { companyId, ...notice });
    },
    isEventHandled: async (eventId) => handled.has(eventId),
    markEventHandled: async (eventId) => {
      handled.add(eventId);
    },
    stripe: async () => (options.configured === false ? null : stripe),
    webUrl: 'https://app.answertrail.test',
    now: () => new Date('2026-12-13T10:00:00.000Z'),
  };

  return { deps, stripe, calls, inStripe, subscriptions, customers, purchases, notices, handled };
}

/** Un webhook firmado con el secreto de los tests, como lo manda Stripe. */
export function signed(event: object, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify(event);
  return { payload, signature: sdk.webhooks.generateTestHeaderString({ payload, secret }) };
}

/** Un evento de Stripe con lo justo. `created` en segundos: 2026-12-13T10:00:00Z. */
export function stripeEvent(id: string, type: string, object: object) {
  return { id, object: 'event', type, created: 1_797_156_000, data: { object } };
}

/** Una suscripción de Stripe con lo justo (las fechas en segundos, como en la API). */
export function stripeSubscription(fields: {
  id: string;
  customer: string;
  status: Stripe.Subscription.Status;
  /** pro_month, business_year…: de ahí salen el producto y el periodo, salvo que se den aparte. */
  lookupKey: string | null;
  product?: string;
  interval?: 'month' | 'year';
  trialEnd?: number | null;
  periodEnd?: number;
  cancelAt?: number | null;
  cancelAtPeriodEnd?: boolean;
}): Stripe.Subscription {
  const [plan, interval] = (fields.lookupKey ?? '').split('_');
  return {
    id: fields.id,
    object: 'subscription',
    customer: fields.customer,
    status: fields.status,
    trial_end: fields.trialEnd ?? null,
    cancel_at: fields.cancelAt ?? null,
    cancel_at_period_end: fields.cancelAtPeriodEnd ?? false,
    items: {
      object: 'list',
      data: [
        {
          price: {
            lookup_key: fields.lookupKey,
            product: fields.product ?? `answertrail_${plan}`,
            recurring: { interval: fields.interval ?? interval },
          },
          current_period_end: fields.periodEnd ?? 1_799_748_000,
        },
      ],
    },
  } as unknown as Stripe.Subscription;
}
