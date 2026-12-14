import { describe, expect, it } from 'vitest';

import { fakeBillingDeps, signed, stripeEvent, stripeSubscription } from './fake-deps';
import { handleWebhook } from './webhook';

const TRIAL_END = 1_798_365_600; // 2026-12-27T10:00:00Z
const PERIOD_END = 1_799_748_000; // 2027-01-12T10:00:00Z

/** Una empresa que ya pasó por Checkout: su cliente de Stripe es cus_1. */
async function withCustomer() {
  const fake = fakeBillingDeps();
  await fake.deps.saveCustomer('acme', 'cus_1');
  return fake;
}

const send = (fake: ReturnType<typeof fakeBillingDeps>, event: object, secret?: string) => {
  const { payload, signature } = signed(event, secret);
  return handleWebhook(payload, signature, fake.deps);
};

describe('POST /billing/webhook: la firma', () => {
  it('una firma mala (otro secreto o ninguna): 400 invalid-signature y no cambia nada', async () => {
    const fake = await withCustomer();
    const event = stripeEvent('evt_1', 'customer.subscription.created', {
      id: 'sub_1',
      customer: 'cus_1',
    });
    await expect(send(fake, event, 'whsec_otro')).rejects.toMatchObject({
      status: 400,
      code: 'invalid-signature',
    });
    await expect(handleWebhook(JSON.stringify(event), undefined, fake.deps)).rejects.toMatchObject({
      status: 400,
      code: 'invalid-signature',
    });
    expect(fake.calls.fetched).toEqual([]);
    expect(fake.handled.size).toBe(0);
  });

  it('sin claves de Stripe: 503 billing-not-configured', async () => {
    const fake = fakeBillingDeps({ configured: false });
    const { payload, signature } = signed(stripeEvent('evt_1', 'invoice.paid', {}));
    await expect(handleWebhook(payload, signature, fake.deps)).rejects.toMatchObject({
      status: 503,
      code: 'billing-not-configured',
    });
  });
});

describe('POST /billing/webhook: la suscripción', () => {
  it('se guarda lo que Stripe dice ahora, no lo que traía el evento (pueden llegar desordenados)', async () => {
    const fake = await withCustomer();
    // El evento es de cuando empezó la prueba; ahora ya está activa y es anual.
    fake.inStripe.set(
      'sub_1',
      stripeSubscription({
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        lookupKey: 'pro_year',
        trialEnd: TRIAL_END,
        periodEnd: PERIOD_END,
      }),
    );
    const old = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'trialing',
      lookupKey: 'pro_month',
    });
    await expect(
      send(fake, stripeEvent('evt_1', 'customer.subscription.created', old)),
    ).resolves.toEqual({ received: true });
    await expect(fake.deps.getSubscription('acme')).resolves.toEqual({
      plan: 'pro',
      interval: 'year',
      status: 'active',
      trialEndsAt: null,
      currentPeriodEnd: '2027-01-12T10:00:00.000Z',
      cancelAt: null,
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
      trialUsed: true,
    });
  });

  it('en prueba: plan Pro hasta el fin de la prueba', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'trialing',
      lookupKey: 'pro_month',
      trialEnd: TRIAL_END,
    });
    fake.inStripe.set('sub_1', sub);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.created', sub));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      plan: 'pro',
      interval: 'month',
      status: 'trialing',
      trialEndsAt: '2026-12-27T10:00:00.000Z',
    });
  });

  it('un evento repetido se atiende una vez (Stripe reintenta)', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      lookupKey: 'business_month',
    });
    fake.inStripe.set('sub_1', sub);
    const event = stripeEvent('evt_1', 'customer.subscription.updated', sub);
    await send(fake, event);
    await expect(send(fake, event)).resolves.toEqual({ received: true });
    expect(fake.calls.fetched).toEqual(['sub_1']);
  });

  it('cancelada (o la prueba acabó sin tarjeta): vuelve a free', async () => {
    const fake = await withCustomer();
    const live = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'trialing',
      lookupKey: 'pro_month',
      trialEnd: TRIAL_END,
    });
    fake.inStripe.set('sub_1', live);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.created', live));
    const dead = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'canceled',
      lookupKey: 'pro_month',
      trialEnd: TRIAL_END,
    });
    fake.inStripe.set('sub_1', dead);
    await send(fake, stripeEvent('evt_2', 'customer.subscription.deleted', dead));
    await expect(fake.deps.getSubscription('acme')).resolves.toEqual({
      plan: 'free',
      interval: null,
      status: 'canceled',
      trialEndsAt: null,
      currentPeriodEnd: null,
      cancelAt: null,
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
      trialUsed: true,
    });
  });

  it('el aviso tardío de una suscripción vieja no le quita el plan a la nueva', async () => {
    const fake = await withCustomer();
    const now = stripeSubscription({
      id: 'sub_2',
      customer: 'cus_1',
      status: 'active',
      lookupKey: 'enterprise_month',
    });
    fake.inStripe.set('sub_2', now);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.created', now));
    const old = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'canceled',
      lookupKey: 'pro_month',
    });
    fake.inStripe.set('sub_1', old);
    await send(fake, stripeEvent('evt_2', 'customer.subscription.deleted', old));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      plan: 'enterprise',
      status: 'active',
      subscriptionId: 'sub_2',
    });
  });

  it('en un precio viejo (sin lookup_key: stripe-setup lo cambió después) se entiende por su producto', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      lookupKey: null,
      product: 'answertrail_business',
      interval: 'year',
    });
    fake.inStripe.set('sub_1', sub);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.updated', sub));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      plan: 'business',
      interval: 'year',
      status: 'active',
    });
  });

  it('cancelada al final del periodo (desde el portal): sigue activa y dice hasta cuándo', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      lookupKey: 'pro_month',
      periodEnd: PERIOD_END,
      cancelAtPeriodEnd: true,
    });
    fake.inStripe.set('sub_1', sub);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.updated', sub));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      plan: 'pro',
      status: 'active',
      cancelAt: '2027-01-12T10:00:00.000Z',
    });
    // Con una fecha propia (cancel_at), esa.
    fake.inStripe.set('sub_1', { ...sub, cancel_at: TRIAL_END, cancel_at_period_end: false });
    await send(fake, stripeEvent('evt_2', 'customer.subscription.updated', sub));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      cancelAt: '2026-12-27T10:00:00.000Z',
    });
  });

  it('a medio pagar (incomplete): sigue en free, sin estado', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'incomplete',
      lookupKey: 'pro_month',
    });
    fake.inStripe.set('sub_1', sub);
    await send(fake, stripeEvent('evt_1', 'customer.subscription.created', sub));
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({
      plan: 'free',
      status: 'none',
      trialUsed: false,
    });
  });

  it('un cliente que no es de ninguna empresa o un precio que no vendemos: se ignora (200)', async () => {
    const fake = await withCustomer();
    const stranger = stripeSubscription({
      id: 'sub_9',
      customer: 'cus_9',
      status: 'active',
      lookupKey: 'pro_month',
    });
    fake.inStripe.set('sub_9', stranger);
    await expect(
      send(fake, stripeEvent('evt_1', 'customer.subscription.created', stranger)),
    ).resolves.toEqual({ received: true });
    const unknownPrice = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      lookupKey: 'gold_month',
    });
    fake.inStripe.set('sub_1', unknownPrice);
    await expect(
      send(fake, stripeEvent('evt_2', 'customer.subscription.created', unknownPrice)),
    ).resolves.toEqual({ received: true });
    await expect(fake.deps.getSubscription('acme')).resolves.toMatchObject({ plan: 'free' });
    expect(fake.handled).toEqual(new Set(['evt_1', 'evt_2']));
  });

  it('si Stripe falla al leer la suscripción: error (500) y Stripe lo reintentará', async () => {
    const fake = await withCustomer();
    const sub = { id: 'sub_404', customer: 'cus_1' };
    await expect(
      send(fake, stripeEvent('evt_1', 'customer.subscription.updated', sub)),
    ).rejects.toThrow('No such subscription');
    expect(fake.handled.size).toBe(0);
  });
});

describe('POST /billing/webhook: el paquete y los avisos', () => {
  it('el paquete pagado suma los créditos una sola vez por sesión de Checkout', async () => {
    const fake = await withCustomer();
    const session = {
      id: 'cs_1',
      object: 'checkout.session',
      mode: 'payment',
      payment_status: 'paid',
      customer: 'cus_1',
      client_reference_id: 'acme',
    };
    await send(fake, stripeEvent('evt_1', 'checkout.session.completed', session));
    // Un pago asíncrono avisa otra vez de la misma sesión: no suma dos veces.
    await send(fake, stripeEvent('evt_2', 'checkout.session.async_payment_succeeded', session));
    expect([...fake.purchases]).toEqual([['cs_1', { companyId: 'acme', credits: 200 }]]);
  });

  it('una sesión sin pagar aún, o la de una suscripción, no suma créditos', async () => {
    const fake = await withCustomer();
    const base = { object: 'checkout.session', customer: 'cus_1', client_reference_id: 'acme' };
    await send(
      fake,
      stripeEvent('evt_1', 'checkout.session.completed', {
        ...base,
        id: 'cs_1',
        mode: 'payment',
        payment_status: 'unpaid',
      }),
    );
    await send(
      fake,
      stripeEvent('evt_2', 'checkout.session.completed', {
        ...base,
        id: 'cs_2',
        mode: 'subscription',
        payment_status: 'paid',
      }),
    );
    expect(fake.purchases.size).toBe(0);
  });

  it('la prueba que termina en 3 días: un aviso, con el plan y la fecha', async () => {
    const fake = await withCustomer();
    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'trialing',
      lookupKey: 'pro_month',
      trialEnd: TRIAL_END,
    });
    await send(fake, stripeEvent('evt_1', 'customer.subscription.trial_will_end', sub));
    expect([...fake.notices]).toEqual([
      [
        'evt_1',
        {
          companyId: 'acme',
          kind: 'TrialWillEnd',
          plan: 'pro',
          trialEndsAt: '2026-12-27T10:00:00.000Z',
        },
      ],
    ]);
  });

  it('un cobro fallido: un aviso con el plan de la empresa; en free no hay nada que avisar', async () => {
    const fake = await withCustomer();
    const invoice = { id: 'in_1', object: 'invoice', customer: 'cus_1' };
    await send(fake, stripeEvent('evt_1', 'invoice.payment_failed', invoice));
    expect(fake.notices.size).toBe(0);

    const sub = stripeSubscription({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'past_due',
      lookupKey: 'business_year',
    });
    fake.inStripe.set('sub_1', sub);
    await send(fake, stripeEvent('evt_2', 'customer.subscription.updated', sub));
    await send(fake, stripeEvent('evt_3', 'invoice.payment_failed', invoice));
    expect([...fake.notices]).toEqual([
      [
        'evt_3',
        {
          companyId: 'acme',
          kind: 'PaymentFailed',
          plan: 'business',
          attemptedAt: '2026-12-13T10:00:00.000Z',
        },
      ],
    ]);
  });

  it('otro tipo de evento: 200 y nada más', async () => {
    const fake = await withCustomer();
    await expect(
      send(fake, stripeEvent('evt_1', 'invoice.paid', { id: 'in_1', customer: 'cus_1' })),
    ).resolves.toEqual({ received: true });
    expect(fake.calls.fetched).toEqual([]);
  });
});
