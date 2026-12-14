// Las llamadas de "Ajustes → Plan" a la API (usage y billing), validando con los contratos, y cómo
// se enseñan el plan y su estado.
import {
  BillingView,
  CheckoutBody,
  type Interval,
  type Plan,
  StripeRedirect,
  UsageView,
} from '@answertrail/contracts';

import { api } from '@/lib/api';
import { errorText } from '@/lib/error-text';

export const getUsage = (): Promise<UsageView> => api('/usage', { schema: UsageView });

export const getBilling = (): Promise<BillingView> => api('/billing', { schema: BillingView });

/** Las páginas de Stripe (Checkout y el portal): la API da la URL y el navegador va a ella. */
export const startCheckout = (body: CheckoutBody): Promise<StripeRedirect> =>
  api('/billing/checkout', {
    method: 'POST',
    body: CheckoutBody.parse(body),
    schema: StripeRedirect,
  });

export const buyPack = (): Promise<StripeRedirect> =>
  api('/billing/pack', { method: 'POST', schema: StripeRedirect });

export const openPortal = (): Promise<StripeRedirect> =>
  api('/billing/portal', { method: 'POST', schema: StripeRedirect });

export const PLAN_LABELS: Record<Plan, string> = {
  free: 'Free',
  pro: 'Pro',
  business: 'Business',
  enterprise: 'Enterprise',
};

export const INTERVAL_LABELS: Record<Interval, string> = { month: 'mensual', year: 'anual' };

/** Lo usado del mes, en %: la barra no pasa de 100 aunque los créditos permitan más. */
export const usagePercent = (used: number, limit: number) =>
  Math.min(100, Math.round((used / limit) * 100));

export const limitText = (limit: number | null) => (limit === null ? 'sin límite' : String(limit));

export const formatUsd = (amount: number) =>
  amount.toLocaleString('es', { style: 'currency', currency: 'USD' });

const day = (iso: string) => new Date(iso).toLocaleDateString('es', { dateStyle: 'medium' });

/** El estado de la suscripción en palabras, con el color de su etiqueta; null si nunca hubo una. */
export function billingNote(
  billing: BillingView,
): { text: string; variant: 'secondary' | 'outline' | 'destructive' } | null {
  switch (billing.status) {
    case 'trialing':
      return {
        text: billing.trialEndsAt ? `En prueba hasta el ${day(billing.trialEndsAt)}` : 'En prueba',
        variant: 'secondary',
      };
    case 'active':
      if (billing.cancelAt) {
        return { text: `Cancelado: termina el ${day(billing.cancelAt)}`, variant: 'outline' };
      }
      return {
        text: billing.currentPeriodEnd
          ? `Activo: se renueva el ${day(billing.currentPeriodEnd)}`
          : 'Activo',
        variant: 'outline',
      };
    case 'past_due':
      return { text: 'Pago pendiente: revisa la tarjeta en el portal', variant: 'destructive' };
    case 'canceled':
      return { text: 'Suscripción cancelada: la empresa está en Free', variant: 'outline' };
    case 'none':
      return null;
  }
}

/** Con una suscripción en marcha, el plan se cambia en el portal de Stripe (con prorrateo). */
const LIVE = new Set<BillingView['status']>(['trialing', 'active', 'past_due']);

/**
 * ¿Se ofrecen los planes (Checkout)? No con una suscripción en marcha, ni al volver de pagar una:
 * el webhook tarda unos segundos, y otro clic compraría una segunda.
 */
export const canChoosePlan = (billing: BillingView, returned: 'checkout' | 'pack' | null) =>
  returned !== 'checkout' && !LIVE.has(billing.status);

const PLAN_ERRORS: Record<string, string> = {
  'billing-not-configured': 'Los cobros no están configurados (faltan las claves de Stripe).',
  'already-subscribed': 'Ya pagas un plan: cámbialo desde el portal de pagos.',
};

/** El texto para la persona de un error al ir a Stripe (Checkout, el paquete o el portal). */
export const planErrorText = (error: Error) =>
  errorText(error, PLAN_ERRORS, 'No pudimos abrir Stripe. Inténtalo de nuevo.');
