// Lo que pide el admin desde "Ajustes → Plan": ver la suscripción, pagar un plan (Checkout), comprar
// el paquete y abrir el Customer Portal de Stripe (cambiar de plan con prorrateo, la tarjeta,
// cancelar, las facturas).
import type { Principal } from '@answertrail/auth';
import {
  type BillingView,
  type CheckoutBody,
  type StripeRedirect,
  TRIAL_DAYS,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { lookupKey, PACK_KEY } from './catalog';
import { type BillingDeps, LIVE_STATUSES, type StripeApi, type Subscription } from './types';

export const notConfigured = (detail = 'faltan las claves de Stripe') =>
  new HttpError(503, 'billing-not-configured', `Los cobros no están configurados: ${detail}`);

export async function getBilling(principal: Principal, deps: BillingDeps): Promise<BillingView> {
  const [stripe, subscription] = await Promise.all([
    deps.stripe(),
    deps.getSubscription(principal.companyId),
  ]);
  const { plan, interval, status, trialEndsAt, currentPeriodEnd, cancelAt } = subscription;
  return {
    configured: stripe !== null,
    plan,
    interval,
    status,
    trialEndsAt,
    currentPeriodEnd,
    cancelAt,
  };
}

export async function startCheckout(
  principal: Principal,
  body: CheckoutBody,
  deps: BillingDeps,
): Promise<StripeRedirect> {
  const stripe = await requireStripe(deps);
  const subscription = await deps.getSubscription(principal.companyId);
  // Con una suscripción de Stripe en marcha se cambia de plan en el portal (con prorrateo), no
  // con otra suscripción. Un plan puesto a mano (set-plan.sh) no tiene subscriptionId.
  if (subscription.subscriptionId && LIVE_STATUSES.has(subscription.status)) {
    throw new HttpError(
      409,
      'already-subscribed',
      'La empresa ya paga un plan: cámbialo en el portal',
    );
  }
  const price = await priceOf(stripe, lookupKey(body.plan, body.interval));
  const trial = body.plan === 'pro' && !subscription.trialUsed;
  return {
    url: await stripe.checkoutUrl({
      mode: 'subscription',
      ...(await common(principal, subscription, stripe, deps, price)),
      success_url: `${planPage(deps)}?checkout=done`,
      // La prueba de Pro, una vez por empresa y sin tarjeta: si al acabar no hay tarjeta, Stripe
      // cancela la suscripción y la empresa vuelve a free.
      ...(trial && {
        payment_method_collection: 'if_required',
        subscription_data: {
          trial_period_days: TRIAL_DAYS,
          trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
        },
      }),
    }),
  };
}

export async function buyPack(principal: Principal, deps: BillingDeps): Promise<StripeRedirect> {
  const stripe = await requireStripe(deps);
  const subscription = await deps.getSubscription(principal.companyId);
  const price = await priceOf(stripe, PACK_KEY);
  return {
    url: await stripe.checkoutUrl({
      mode: 'payment',
      ...(await common(principal, subscription, stripe, deps, price)),
      success_url: `${planPage(deps)}?pack=done`,
    }),
  };
}

export async function openPortal(principal: Principal, deps: BillingDeps): Promise<StripeRedirect> {
  const stripe = await requireStripe(deps);
  const subscription = await deps.getSubscription(principal.companyId);
  const customer = await customerOf(principal.companyId, subscription, stripe, deps);
  return { url: await stripe.portalUrl(customer, planPage(deps)) };
}

const planPage = (deps: BillingDeps) => `${deps.webUrl}/settings/plan`;

async function requireStripe(deps: BillingDeps): Promise<StripeApi> {
  const stripe = await deps.stripe();
  if (!stripe) throw notConfigured();
  return stripe;
}

async function priceOf(stripe: StripeApi, lookupKey: string): Promise<string> {
  const price = await stripe.priceId(lookupKey);
  if (!price) throw notConfigured(`falta el precio ${lookupKey} (scripts/stripe-setup.sh)`);
  return price;
}

/** Una sesión de Checkout caduca a la media hora (lo mínimo en Stripe). */
const CHECKOUT_TTL_SECONDS = 30 * 60;

/**
 * Lo que comparten las dos sesiones de Checkout: el cliente, el precio, la vuelta y la caducidad
 * (una pestaña olvidada no paga un plan horas después).
 */
async function common(
  principal: Principal,
  subscription: Subscription,
  stripe: StripeApi,
  deps: BillingDeps,
  price: string,
) {
  return {
    customer: await customerOf(principal.companyId, subscription, stripe, deps),
    client_reference_id: principal.companyId,
    line_items: [{ price, quantity: 1 }],
    cancel_url: planPage(deps),
    expires_at: Math.floor(deps.now().getTime() / 1000) + CHECKOUT_TTL_SECONDS,
  };
}

/** El cliente de Stripe de la empresa; el primero que se guarda gana si hay dos clics a la vez. */
async function customerOf(
  companyId: string,
  subscription: Subscription,
  stripe: StripeApi,
  deps: BillingDeps,
): Promise<string> {
  if (subscription.customerId) return subscription.customerId;
  return deps.saveCustomer(companyId, await stripe.createCustomer(companyId));
}
