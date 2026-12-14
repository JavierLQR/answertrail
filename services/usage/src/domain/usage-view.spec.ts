import type { Principal } from '@answertrail/auth';
import { PLANS } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeUsageDeps } from './fake-deps';
import { reserveQuota } from './reserve';
import { getUsage } from './usage-view';

const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'member' };
const NOW = new Date('2026-12-13T10:00:00.000Z');

describe('GET /usage', () => {
  it('el plan, lo usado este mes, los créditos, los documentos y el coste estimado', async () => {
    const fake = fakeUsageDeps({ credits: 200 });
    await reserveQuota(
      { companyId: 'acme', questionnaireId: 'q_1', questions: 12, month: '2026-12' },
      fake.deps,
    );
    await fake.deps.addTokens('acme', '2026-12', 48_000);
    await fake.deps.addDocument('acme', 'd_1');
    await expect(getUsage(ana, fake.deps, NOW)).resolves.toEqual({
      plan: 'free',
      limits: PLANS.free,
      month: '2026-12',
      questionsUsed: 12,
      credits: 200,
      documents: 1,
      tokens: 48_000,
      estimatedCostUsd: 0.0192,
    });
  });

  it('cada empresa ve lo suyo; el mes que empieza va de cero', async () => {
    const fake = fakeUsageDeps();
    await reserveQuota(
      { companyId: 'acme', questionnaireId: 'q_1', questions: 12, month: '2026-12' },
      fake.deps,
    );
    const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'admin' };
    await expect(getUsage(beto, fake.deps, NOW)).resolves.toMatchObject({ questionsUsed: 0 });
    await expect(
      getUsage(ana, fake.deps, new Date('2027-01-01T00:00:00.000Z')),
    ).resolves.toMatchObject({
      month: '2027-01',
      questionsUsed: 0,
    });
  });
});
