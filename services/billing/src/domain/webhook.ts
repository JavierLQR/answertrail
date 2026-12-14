// Los webhooks de Stripe (POST /billing/webhook, sin sesión: los protege su firma). Cada evento se
// atiende una vez (STRIPEEVENT#<id>), y lo que hace es idempotente por si se repite antes de
// apuntarlo: la suscripción se vuelve a leer de Stripe, la compra va por su sesión y el aviso por
// el evento.
import { Interval, PACK_CREDITS, Plan } from '@answertrail/contracts';
import { HttpError, logger } from '@answertrail/lambda';
import type Stripe from 'stripe';

import { notConfigured } from './checkout';
import { type BillingDeps, LIVE_STATUSES, type StripeApi, type SubscriptionState } from './types';

export async function handleWebhook(
  payload: string,
  signature: string | undefined,
  deps: BillingDeps,
): Promise<{ received: true }> {
  const stripe = await deps.stripe();
  if (!stripe) throw notConfigured();
  let event: Stripe.Event;
  try {
    event = stripe.verifyEvent(payload, signature ?? '');
  } catch {
    throw new HttpError(400, 'invalid-signature', 'La firma del webhook no es válida');
  }
  if (await deps.isEventHandled(event.id)) return { received: true };
  await handle(event, stripe, deps);
  await deps.markEventHandled(event.id);
  return { received: true };
}

async function handle(event: Stripe.Event, stripe: StripeApi, deps: BillingDeps): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      // El paquete (el único pago único); las suscripciones llegan por sus propios eventos.
      const session = event.data.object;
      if (session.mode !== 'payment' || session.payment_status !== 'paid') return;
      const companyId = await companyOf(session.customer, deps);
      if (companyId) await deps.recordPurchase(companyId, session.id, PACK_CREDITS);
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const companyId = await companyOf(event.data.object.customer, deps);
      if (!companyId) return;
      // Los eventos pueden llegar desordenados: manda lo que Stripe dice ahora.
      const state = toState(await stripe.getSubscription(event.data.object.id));
      if (!state) return;
      const stored = await deps.getSubscription(companyId);
      if (
        LIVE_STATUSES.has(state.status) &&
        LIVE_STATUSES.has(stored.status) &&
        stored.subscriptionId &&
        stored.subscriptionId !== state.subscriptionId
      ) {
        // Dos Checkout a la vez (otra pestaña, otro admin): las dos cobran. Que no pase callado.
        logger.warn('Dos suscripciones en marcha para la misma empresa: cancela una en Stripe', {
          companyId,
          kept: state.subscriptionId,
          other: stored.subscriptionId,
        });
      }
      await deps.applySubscription(companyId, state);
      return;
    }
    case 'customer.subscription.trial_will_end': {
      const subscription = event.data.object;
      const companyId = await companyOf(subscription.customer, deps);
      const price = priceOf(subscription);
      if (!companyId || !price || !subscription.trial_end) return;
      await deps.recordNotice(companyId, event.id, {
        kind: 'TrialWillEnd',
        plan: price.plan,
        trialEndsAt: iso(subscription.trial_end),
      });
      return;
    }
    case 'invoice.payment_failed': {
      const companyId = await companyOf(event.data.object.customer, deps);
      if (!companyId) return;
      const { plan } = await deps.getSubscription(companyId);
      if (plan === 'free') return;
      await deps.recordNotice(companyId, event.id, {
        kind: 'PaymentFailed',
        plan,
        attemptedAt: iso(event.created),
      });
      return;
    }
    default:
      return;
  }
}

/** La empresa de un cliente de Stripe (lo creó billing); null si no es de ninguna. */
async function companyOf(
  customer: string | { id: string } | null,
  deps: BillingDeps,
): Promise<string | null> {
  const id = typeof customer === 'string' ? customer : customer?.id;
  const companyId = id ? await deps.findCompany(id) : null;
  if (!companyId)
    logger.warn('Un evento de Stripe de un cliente que no es de ninguna empresa', { customer: id });
  return companyId;
}

/** Lo que una suscripción de Stripe deja en la empresa; null si su precio no es de un plan. */
function toState(subscription: Stripe.Subscription): SubscriptionState | null {
  const trialUsed = subscription.trial_end !== null;
  if (!LIVE_STATUSES.has(subscription.status as never)) {
    return {
      plan: 'free',
      interval: null,
      // A medio pagar (incomplete) aún no hubo plan; lo demás es una suscripción que acabó.
      status: subscription.status === 'incomplete' ? 'none' : 'canceled',
      trialEndsAt: null,
      currentPeriodEnd: null,
      cancelAt: null,
      subscriptionId: subscription.id,
      trialUsed,
    };
  }
  const price = priceOf(subscription);
  if (!price) return null;
  const status = subscription.status as 'trialing' | 'active' | 'past_due';
  const periodEnd = subscription.items.data[0]?.current_period_end;
  // Cancelada desde el portal: sigue hasta su fecha (cancel_at) o hasta el final del periodo.
  const cancelAt =
    subscription.cancel_at ?? (subscription.cancel_at_period_end ? periodEnd : undefined);
  return {
    ...price,
    status,
    trialEndsAt:
      status === 'trialing' && subscription.trial_end ? iso(subscription.trial_end) : null,
    currentPeriodEnd: periodEnd ? iso(periodEnd) : null,
    cancelAt: cancelAt ? iso(cancelAt) : null,
    subscriptionId: subscription.id,
    trialUsed,
  };
}

/**
 * El plan, por el producto del precio (los de stripe-setup tienen id fijo: answertrail_pro…), y el
 * periodo, por el del precio: así un precio viejo, que ya no tiene lookup_key porque stripe-setup
 * lo cambió, se sigue entendiendo.
 */
function priceOf(subscription: Stripe.Subscription): { plan: Plan; interval: Interval } | null {
  const price = subscription.items.data[0]?.price;
  const product = typeof price?.product === 'string' ? price.product : price?.product?.id;
  const plan = Plan.safeParse(product?.replace(/^answertrail_/, ''));
  const interval = Interval.safeParse(price?.recurring?.interval);
  if (!plan.success || plan.data === 'free' || !interval.success) {
    logger.warn('Una suscripción de Stripe con un precio que no es de un plan', { product });
    return null;
  }
  return { plan: plan.data, interval: interval.data };
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
