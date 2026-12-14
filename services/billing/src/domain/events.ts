// Las reglas del relay de billing: qué cambio de la tabla publica qué evento. Lo escuchan usage (el
// plan y los créditos), documents y accounts (los límites) y emails (los avisos).
import { type OutgoingEvent, PLANS } from '@answertrail/contracts';

import type { BillingChange, SubscriptionImage } from './types';

export function billingEvents(change: BillingChange): OutgoingEvent[] {
  if (change.kind === 'subscription') {
    // Solo un cambio de plan, periodo o prueba es noticia (no el estado, ni el periodo pagado).
    const before = planOf(change.old);
    const after = planOf(change.new);
    if (!change.new || JSON.stringify(before) === JSON.stringify(after)) return [];
    return [
      {
        type: 'PlanChanged',
        companyId: change.new.companyId,
        actorId: null,
        correlationId: `plan:${change.new.companyId}`,
        data: { ...after, limits: PLANS[after.plan] },
      },
    ];
  }

  if (change.eventName !== 'INSERT' || !change.new) return [];
  if (change.kind === 'purchase') {
    const { companyId, purchaseId, credits } = change.new;
    return [
      {
        type: 'CreditsPurchased',
        companyId,
        actorId: null,
        correlationId: `purchase:${purchaseId}`,
        data: { credits },
      },
    ];
  }

  const { companyId, noticeId, ...notice } = change.new;
  const envelope = { companyId, actorId: null, correlationId: `stripe:${noticeId}` };
  return notice.kind === 'TrialWillEnd'
    ? [
        {
          ...envelope,
          type: 'TrialWillEnd',
          data: { plan: notice.plan, trialEndsAt: notice.trialEndsAt },
        },
      ]
    : [
        {
          ...envelope,
          type: 'PaymentFailed',
          data: { plan: notice.plan, attemptedAt: notice.attemptedAt },
        },
      ];
}

/** El plan de una ficha; sin ficha o sin plan, free. */
function planOf(image: SubscriptionImage | undefined) {
  return {
    plan: image?.plan ?? 'free',
    interval: image?.interval ?? null,
    trialEndsAt: image?.trialEndsAt ?? null,
  };
}
