// Cómo se llaman los planes y los periodos en la web (los usan el plan y el historial).
import type { Interval, Plan } from '@answertrail/contracts';

export const PLAN_LABELS: Record<Plan, string> = {
  free: 'Free',
  pro: 'Pro',
  business: 'Business',
  enterprise: 'Enterprise',
};

export const INTERVAL_LABELS: Record<Interval, string> = { month: 'mensual', year: 'anual' };
