// Los eventos de billing (fase 3): el único servicio que habla con Stripe los publica desde su
// tabla (relay).
import { z } from 'zod';

import { Interval, Plan, PlanLimits } from '../http/plans';

/** El plan de la empresa cambió (suscripción, prueba, cambio, pago fallido que acaba en free). */
export const PlanChanged = z.object({
  plan: Plan,
  interval: Interval.nullable(),
  limits: PlanLimits,
  trialEndsAt: z.iso.datetime().nullable(),
});

/** Se compró el paquete extra. */
export const CreditsPurchased = z.object({ credits: z.number().int().positive() });

/** La prueba termina pronto (Stripe avisa 3 días antes). */
export const TrialWillEnd = z.object({ plan: Plan, trialEndsAt: z.iso.datetime() });

/** No se pudo cobrar la renovación. */
export const PaymentFailed = z.object({ plan: Plan, attemptedAt: z.iso.datetime() });
