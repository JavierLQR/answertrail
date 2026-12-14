// GET /usage: lo que la web enseña en "Plan" (y en el aviso de cupo): el plan, lo usado este mes
// (UTC), los créditos, los documentos y el coste estimado de la IA.
import type { Principal } from '@answertrail/auth';
import type { UsageView } from '@answertrail/contracts';

import { monthOf } from './consumer';
import { estimatedCostUsd } from './cost';
import type { UsageDeps } from './types';

export async function getUsage(
  principal: Principal,
  deps: UsageDeps,
  now: Date,
): Promise<UsageView> {
  const { companyId } = principal;
  const month = monthOf(now.toISOString());
  const [account, usage, documents] = await Promise.all([
    deps.getAccount(companyId),
    deps.getMonth(companyId, month),
    deps.countDocuments(companyId),
  ]);
  return {
    plan: account.plan,
    limits: account.limits,
    month,
    questionsUsed: usage.questionsUsed,
    credits: account.credits,
    documents,
    tokens: usage.tokens,
    estimatedCostUsd: estimatedCostUsd(usage.tokens),
  };
}
