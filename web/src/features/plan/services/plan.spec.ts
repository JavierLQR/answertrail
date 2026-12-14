import type { BillingView } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api';

import {
  billingNote,
  canChoosePlan,
  formatUsd,
  limitText,
  planErrorText,
  usagePercent,
} from './plan';

const billing = (overrides: Partial<BillingView>): BillingView => ({
  configured: true,
  plan: 'pro',
  interval: 'month',
  status: 'active',
  trialEndsAt: null,
  currentPeriodEnd: null,
  cancelAt: null,
  ...overrides,
});

describe('la página del plan', () => {
  it('la barra del mes: el porcentaje usado, sin pasar de 100', () => {
    expect(usagePercent(40, 50)).toBe(80);
    expect(usagePercent(0, 500)).toBe(0);
    expect(usagePercent(60, 50)).toBe(100);
  });

  it('el estado de la suscripción, en palabras (y nada si nunca hubo una)', () => {
    expect(
      billingNote(billing({ status: 'trialing', trialEndsAt: '2026-12-27T10:00:00.000Z' })),
    ).toEqual({ text: 'En prueba hasta el 27 dic 2026', variant: 'secondary' });
    expect(
      billingNote(billing({ status: 'active', currentPeriodEnd: '2027-01-12T10:00:00.000Z' })),
    ).toEqual({ text: 'Activo: se renueva el 12 ene 2027', variant: 'outline' });
    expect(billingNote(billing({ status: 'active' }))).toEqual({
      text: 'Activo',
      variant: 'outline',
    });
    expect(billingNote(billing({ status: 'past_due' }))).toEqual({
      text: 'Pago pendiente: revisa la tarjeta en el portal',
      variant: 'destructive',
    });
    expect(billingNote(billing({ plan: 'free', interval: null, status: 'canceled' }))).toEqual({
      text: 'Suscripción cancelada: la empresa está en Free',
      variant: 'outline',
    });
    expect(billingNote(billing({ plan: 'free', interval: null, status: 'none' }))).toBeNull();
  });

  it('cancelado desde el portal: sigue activo hasta su fecha, y lo dice', () => {
    expect(
      billingNote(
        billing({
          status: 'active',
          currentPeriodEnd: '2027-01-12T10:00:00.000Z',
          cancelAt: '2027-01-12T10:00:00.000Z',
        }),
      ),
    ).toEqual({ text: 'Cancelado: termina el 12 ene 2027', variant: 'outline' });
  });

  it('los planes se ofrecen sin una suscripción en marcha, y no al volver de pagar uno', () => {
    expect(canChoosePlan(billing({ plan: 'free', status: 'none' }), null)).toBe(true);
    expect(canChoosePlan(billing({ plan: 'free', status: 'canceled' }), null)).toBe(true);
    expect(canChoosePlan(billing({ status: 'active' }), null)).toBe(false);
    // Recién pagado, el webhook aún no llegó: otro clic compraría una segunda suscripción.
    expect(canChoosePlan(billing({ plan: 'free', status: 'none' }), 'checkout')).toBe(false);
    expect(canChoosePlan(billing({ plan: 'free', status: 'none' }), 'pack')).toBe(true);
  });

  it('un límite, o "sin límite"; el coste en dólares', () => {
    expect(limitText(50)).toBe('50');
    expect(limitText(null)).toBe('sin límite');
    expect(formatUsd(0.0192)).toBe('0,02\u00a0US$'); // con espacio duro, como lo escribe Intl
  });

  it('los errores de los cobros, con su texto', () => {
    expect(planErrorText(new ApiError(503, 'billing-not-configured'))).toBe(
      'Los cobros no están configurados (faltan las claves de Stripe).',
    );
    expect(planErrorText(new ApiError(409, 'already-subscribed'))).toBe(
      'Ya pagas un plan: cámbialo desde el portal de pagos.',
    );
    expect(planErrorText(new ApiError(500, 'internal'))).toBe(
      'No pudimos abrir Stripe. Inténtalo de nuevo.',
    );
  });
});
