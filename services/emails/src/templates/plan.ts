// Los avisos del plan (fase 3), a los admins: la prueba que termina y el cobro fallido son
// esenciales; el 80 % de las preguntas del mes es opcional (lleva el enlace para darse de baja).
import { PACK_CREDITS, type Plan } from '@answertrail/contracts';

import { escapeHtml } from './escape';
import { button, type Email, layout, longDate, longDateTime } from './layout';

const PLAN_NAMES: Record<Plan, string> = {
  free: 'Free',
  pro: 'Pro',
  business: 'Business',
  enterprise: 'Enterprise',
};

const hello = (name: string) => `<p>Hola, ${escapeHtml(name)}:</p>`;

export function trialEndingEmail(input: {
  name: string;
  plan: Plan;
  trialEndsAt: string;
  planUrl: string;
}): Email {
  const plan = PLAN_NAMES[input.plan];
  return {
    subject: `Tu prueba de ${plan} termina el ${longDate(input.trialEndsAt)}`,
    optional: false,
    html: layout(
      [
        hello(input.name),
        `<p>La prueba de ${plan} termina el ${longDateTime(input.trialEndsAt)}. Si para entonces no hay una tarjeta, la empresa vuelve al plan Free: no se borra nada, pero vuelven sus límites.</p>`,
        `<p>${button(input.planUrl, 'Ver el plan')}</p>`,
      ].join(''),
    ),
  };
}

export function paymentFailedEmail(input: {
  name: string;
  plan: Plan;
  attemptedAt: string;
  planUrl: string;
}): Email {
  const plan = PLAN_NAMES[input.plan];
  return {
    subject: `No pudimos cobrar tu plan ${plan}`,
    optional: false,
    html: layout(
      [
        hello(input.name),
        `<p>El ${longDate(input.attemptedAt)} no pudimos cobrar el plan ${plan}. Stripe lo volverá a intentar estos días; si no lo consigue, la empresa volverá al plan Free.</p>`,
        '<p>Revisa la tarjeta desde el portal de pagos:</p>',
        `<p>${button(input.planUrl, 'Revisar la tarjeta')}</p>`,
      ].join(''),
    ),
  };
}

export function quotaWarningEmail(input: {
  name: string;
  used: number;
  limit: number;
  planUrl: string;
  unsubscribeUrl: string;
}): Email {
  return {
    subject: 'Has usado el 80 % de tus preguntas de este mes',
    optional: true,
    html: layout(
      [
        hello(input.name),
        `<p>Lleváis ${input.used} de ${input.limit} preguntas este mes. Cuando se acaben, los cuestionarios nuevos esperarán a tener cupo: puedes comprar ${PACK_CREDITS} preguntas más o cambiar de plan.</p>`,
        `<p>${button(input.planUrl, 'Ver el plan')}</p>`,
      ].join(''),
      `¿No quieres estos avisos? <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b7280">Darme de baja</a>.`,
    ),
  };
}
