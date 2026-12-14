// Prepara la cuenta de Stripe (modo test): los productos, sus precios con lookup_key (los que pide
// el checkout) y la configuración del Customer Portal. Repetirlo no duplica nada: busca antes de
// crear, y un precio que cambió en los contratos se crea de nuevo y se lleva su lookup_key. Se usa a
// través de scripts/stripe-setup.sh, que lee la clave de .env.
import { loadConfig } from '@answertrail/lambda';
import Stripe from 'stripe';
import { z } from 'zod';

import { CATALOG } from '../src/domain/catalog';
import { PORTAL_TAG } from '../src/stripe';

const { STRIPE_SECRET_KEY } = loadConfig(
  z.object({
    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^(sk|rk)_test_/, 'solo una clave de prueba (sk_test_… o rk_test_…)'),
  }),
);
const stripe = new Stripe(STRIPE_SECRET_KEY);

// 1. Los productos, con un id fijo (answertrail_pro…): activos y con su nombre.
for (const { product, name } of new Map(CATALOG.map((price) => [price.product, price])).values()) {
  try {
    await stripe.products.update(product, { name, active: true });
    console.log(`Producto ${product}: ya estaba`);
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
    if (error.code !== 'resource_missing') throw error;
    await stripe.products.create({ id: product, name });
    console.log(`Producto ${product}: creado`);
  }
}

// 2. Los precios, por su lookup_key.
const existing = await stripe.prices.list({
  lookup_keys: CATALOG.map((price) => price.lookupKey),
  active: true,
  limit: 100,
});
const priceIds = new Map<string, string>();
for (const wanted of CATALOG) {
  const found = existing.data.find((price) => price.lookup_key === wanted.lookupKey);
  const same =
    found !== undefined &&
    found.product === wanted.product &&
    found.currency === 'usd' &&
    found.unit_amount === wanted.amount &&
    (found.recurring?.interval ?? null) === wanted.interval;
  if (found && same) {
    priceIds.set(wanted.lookupKey, found.id);
    console.log(`Precio ${wanted.lookupKey}: ya estaba`);
    continue;
  }
  const created = await stripe.prices.create({
    product: wanted.product,
    currency: 'usd',
    unit_amount: wanted.amount,
    lookup_key: wanted.lookupKey,
    transfer_lookup_key: true,
    ...(wanted.interval && { recurring: { interval: wanted.interval } }),
  });
  priceIds.set(wanted.lookupKey, created.id);
  console.log(`Precio ${wanted.lookupKey}: ${found ? 'cambió, creado de nuevo' : 'creado'}`);
}

// 3. El portal: cambiar de plan (con prorrateo) entre los precios de suscripción, la tarjeta,
// cancelar al final del periodo y las facturas. Lo encuentra billing por su metadata.
const products = [
  ...new Set(CATALOG.filter((price) => price.interval).map((price) => price.product)),
];
const features: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
  invoice_history: { enabled: true },
  payment_method_update: { enabled: true },
  subscription_cancel: { enabled: true, mode: 'at_period_end' },
  subscription_update: {
    enabled: true,
    default_allowed_updates: ['price'],
    proration_behavior: 'create_prorations',
    products: products.map((product) => ({
      product,
      prices: CATALOG.filter((price) => price.product === product).map(
        (price) => priceIds.get(price.lookupKey) ?? '',
      ),
    })),
  },
};
const configurations = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
const ours = configurations.data.find(
  (configuration) => configuration.metadata?.answertrail === PORTAL_TAG,
);
if (ours) {
  await stripe.billingPortal.configurations.update(ours.id, { features });
  console.log('Portal: actualizado');
} else {
  await stripe.billingPortal.configurations.create({
    features,
    business_profile: { headline: 'AnswerTrail: tu plan' },
    metadata: { answertrail: PORTAL_TAG },
  });
  console.log('Portal: creado');
}

// Lo que la API no deja configurar: qué pasa cuando fallan todos los reintentos de un cobro.
console.log(
  'Falta un ajuste a mano: en el Dashboard (Billing → Revenue recovery → Retries), que la ' +
    'suscripción se cancele cuando fallen todos los reintentos (así un pago fallido acaba en Free).',
);
