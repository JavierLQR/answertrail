import type { Principal } from '@answertrail/auth';
import { HttpError } from '@answertrail/lambda';
import { describe, expect, it } from 'vitest';

import { buyPack, getBilling, openPortal, startCheckout } from './checkout';
import { fakeBillingDeps } from './fake-deps';

const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'admin' };
const PLAN_PAGE = 'https://app.answertrail.test/settings/plan';

describe('GET /billing', () => {
  it('una empresa sin suscripción: free, sin estado, y si Stripe está configurado', async () => {
    const view = {
      plan: 'free',
      interval: null,
      status: 'none',
      trialEndsAt: null,
      currentPeriodEnd: null,
      cancelAt: null,
    };
    await expect(getBilling(ana, fakeBillingDeps().deps)).resolves.toEqual({
      configured: true,
      ...view,
    });
    await expect(getBilling(ana, fakeBillingDeps({ configured: false }).deps)).resolves.toEqual({
      configured: false,
      ...view,
    });
  });
});

describe('POST /billing/checkout', () => {
  it('Pro por primera vez: 14 días de prueba sin tarjeta, y el cliente de Stripe se guarda', async () => {
    const fake = fakeBillingDeps();
    await expect(
      startCheckout(ana, { plan: 'pro', interval: 'month' }, fake.deps),
    ).resolves.toEqual({ url: 'https://checkout.stripe.test/c/1' });
    expect(fake.calls.checkouts[0]).toEqual({
      mode: 'subscription',
      customer: 'cus_1',
      client_reference_id: 'acme',
      line_items: [{ price: 'price_pro_month', quantity: 1 }],
      success_url: `${PLAN_PAGE}?checkout=done`,
      cancel_url: PLAN_PAGE,
      payment_method_collection: 'if_required',
      subscription_data: {
        trial_period_days: 14,
        trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
      },
      // Caduca a la media hora (lo mínimo en Stripe): una pestaña olvidada no paga otro plan.
      expires_at: 1_797_157_800,
    });
    await expect(fake.deps.findCompany('cus_1')).resolves.toBe('acme');

    // Otro intento (cerró Checkout sin pagar): el mismo cliente, no uno nuevo.
    await startCheckout(ana, { plan: 'business', interval: 'year' }, fake.deps);
    expect(fake.calls.customers).toEqual(['acme']);
    expect(fake.calls.checkouts[1]).toMatchObject({
      customer: 'cus_1',
      line_items: [{ price: 'price_business_year', quantity: 1 }],
    });
    expect(fake.calls.checkouts[1]).not.toHaveProperty('subscription_data');
    expect(fake.calls.checkouts[1]).not.toHaveProperty('payment_method_collection');
  });

  it('la prueba es una sola vez: quien ya la usó paga Pro desde el principio', async () => {
    const fake = fakeBillingDeps();
    fake.subscriptions.set('acme', {
      ...(await fake.deps.getSubscription('acme')),
      status: 'canceled',
      customerId: 'cus_9',
      subscriptionId: 'sub_old',
      trialUsed: true,
    });
    await startCheckout(ana, { plan: 'pro', interval: 'year' }, fake.deps);
    expect(fake.calls.checkouts[0]).toMatchObject({
      customer: 'cus_9',
      line_items: [{ price: 'price_pro_year', quantity: 1 }],
    });
    expect(fake.calls.checkouts[0]).not.toHaveProperty('subscription_data');
  });

  it('con una suscripción de Stripe en marcha: 409 already-subscribed (se cambia en el portal)', async () => {
    const fake = fakeBillingDeps();
    for (const status of ['trialing', 'active', 'past_due'] as const) {
      fake.subscriptions.set('acme', {
        ...(await fake.deps.getSubscription('acme')),
        plan: 'pro',
        status,
        customerId: 'cus_9',
        subscriptionId: 'sub_1',
      });
      await expect(
        startCheckout(ana, { plan: 'business', interval: 'month' }, fake.deps),
      ).rejects.toMatchObject({ status: 409, code: 'already-subscribed' });
    }
    expect(fake.calls.checkouts).toEqual([]);
  });

  it('un plan puesto a mano (set-plan, sin suscripción de Stripe) sí deja pagar', async () => {
    const fake = fakeBillingDeps();
    fake.subscriptions.set('acme', {
      ...(await fake.deps.getSubscription('acme')),
      plan: 'business',
      status: 'active',
    });
    await expect(
      startCheckout(ana, { plan: 'pro', interval: 'month' }, fake.deps),
    ).resolves.toHaveProperty('url');
  });

  it('sin el precio en Stripe (falta stripe-setup.sh): 503 y no crea clientes', async () => {
    const fake = fakeBillingDeps({ prices: [] });
    await expect(
      startCheckout(ana, { plan: 'pro', interval: 'month' }, fake.deps),
    ).rejects.toMatchObject({ status: 503, code: 'billing-not-configured' });
    expect(fake.calls.customers).toEqual([]);
  });
});

describe('POST /billing/pack y POST /billing/portal', () => {
  it('el paquete: un pago único con el precio pack_200', async () => {
    const fake = fakeBillingDeps();
    await expect(buyPack(ana, fake.deps)).resolves.toEqual({
      url: 'https://checkout.stripe.test/c/1',
    });
    expect(fake.calls.checkouts[0]).toEqual({
      mode: 'payment',
      customer: 'cus_1',
      client_reference_id: 'acme',
      line_items: [{ price: 'price_pack_200', quantity: 1 }],
      success_url: `${PLAN_PAGE}?pack=done`,
      cancel_url: PLAN_PAGE,
      expires_at: 1_797_157_800,
    });
  });

  it('el portal del cliente de la empresa, que vuelve a la página del plan', async () => {
    const fake = fakeBillingDeps();
    await expect(openPortal(ana, fake.deps)).resolves.toEqual({
      url: 'https://billing.stripe.test/p/cus_1',
    });
    await openPortal(ana, fake.deps);
    expect(fake.calls.customers).toEqual(['acme']);
    expect(fake.calls.portals).toEqual(['cus_1', 'cus_1']);
  });

  it('dos clics a la vez sin cliente: se queda el primero que se guardó', async () => {
    const fake = fakeBillingDeps();
    const urls = await Promise.all([openPortal(ana, fake.deps), openPortal(ana, fake.deps)]);
    expect(urls.map(({ url }) => url)).toEqual([
      'https://billing.stripe.test/p/cus_1',
      'https://billing.stripe.test/p/cus_1',
    ]);
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({ customerId: 'cus_1' });
  });
});

describe('sin claves de Stripe', () => {
  it('checkout, paquete y portal responden 503 billing-not-configured', async () => {
    const { deps } = fakeBillingDeps({ configured: false });
    for (const call of [
      () => startCheckout(ana, { plan: 'pro', interval: 'month' }, deps),
      () => buyPack(ana, deps),
      () => openPortal(ana, deps),
    ]) {
      const error = await call().catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ status: 503, code: 'billing-not-configured' });
    }
  });
});
