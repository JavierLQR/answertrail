// Stripe con su SDK (modo test). Las claves están en SSM (las pone scripts/secrets.sh desde .env) y
// son opcionales: sin ellas billing responde 503 billing-not-configured y todo sigue en free.
import { parseJson } from '@answertrail/contracts';
import { forgetParameter, getParameter, logger } from '@answertrail/lambda';
import Stripe from 'stripe';
import { z } from 'zod';

import type { StripeApi } from './domain/types';

// Solo modo test (sk_test_ o la restringida rk_test_): una clave real nunca llega a cobrar.
export const StripeKeys = z.object({
  secretKey: z.string().regex(/^(sk|rk)_test_/),
  webhookSecret: z.string().startsWith('whsec_'),
});
type StripeKeys = z.infer<typeof StripeKeys>;

/**
 * Las claves de `param`, o null si no hay (o no valen: lo dice el log, sin enseñarlas). Se leen en
 * cada petición, sin caché (billing recibe pocas): ponerlas, rotarlas o quitarlas con secrets.sh
 * vale al momento.
 */
export async function readStripeKeys(param: string): Promise<StripeKeys | null> {
  forgetParameter(param);
  let text: string;
  try {
    text = await getParameter(param, { decrypt: true });
  } catch (error) {
    if (error instanceof Error && error.name === 'ParameterNotFound') return null;
    throw error;
  }
  try {
    return parseJson(StripeKeys, text);
  } catch {
    logger.error('Las claves de Stripe de SSM no son { secretKey: sk_test_…, webhookSecret }', {
      param,
    });
    return null;
  }
}

/** La marca (metadata.answertrail) de la configuración del portal que crea stripe-setup.sh. */
export const PORTAL_TAG = 'portal';

export function createStripeApi(keys: StripeKeys): StripeApi {
  const stripe = new Stripe(keys.secretKey);
  return {
    verifyEvent: (payload, signature) =>
      stripe.webhooks.constructEvent(payload, signature, keys.webhookSecret),
    createCustomer: async (companyId) =>
      (await stripe.customers.create({ metadata: { companyId } })).id,
    priceId: async (lookupKey) =>
      (await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 })).data[0]
        ?.id ?? null,
    checkoutUrl: async (params) => {
      const { url } = await stripe.checkout.sessions.create(params);
      if (!url) throw new Error('Stripe no devolvió la URL de Checkout');
      return url;
    },
    portalUrl: async (customer, returnUrl) => {
      // ponytail: se busca cada vez (abrir el portal es raro); sin la de stripe-setup.sh, la de
      // Stripe por defecto.
      const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
      const configuration = data.find(({ metadata }) => metadata?.answertrail === PORTAL_TAG)?.id;
      const session = await stripe.billingPortal.sessions.create({
        customer,
        return_url: returnUrl,
        ...(configuration && { configuration }),
      });
      return session.url;
    },
    getSubscription: (id) => stripe.subscriptions.retrieve(id),
  };
}
