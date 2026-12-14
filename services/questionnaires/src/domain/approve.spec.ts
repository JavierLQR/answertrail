import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { approveQuestionnaire } from './questionnaires';
import type { QuestionnaireRecord } from './types';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'member' };
const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'member' };

async function withHeader(overrides: Partial<QuestionnaireRecord>) {
  const fake = fakeDeps();
  await fake.deps.createQuestionnaire({
    companyId: 'acme',
    questionnaireId: QNR,
    fileName: 'a.xlsx',
    size: 1,
    format: 'xlsx',
    status: 'READY',
    total: 2,
    done: 2,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T11:00:00.000Z',
    ...overrides,
  });
  return fake;
}

describe('approveQuestionnaire', () => {
  it('listo y sin nada por revisar: APPROVED, con quién y cuándo', async () => {
    const fake = await withHeader({});

    await expect(approveQuestionnaire(ana, QNR, fake.deps)).resolves.toMatchObject({
      status: 'APPROVED',
      approvedBy: 'u_ana',
      approvedAt: '2026-12-13T12:00:00.000Z',
    });
  });

  it('repetirlo responde lo mismo que la primera vez', async () => {
    const fake = await withHeader({});
    const first = await approveQuestionnaire(ana, QNR, fake.deps);

    await expect(approveQuestionnaire(ana, QNR, fake.deps)).resolves.toEqual(first);
  });

  it('con preguntas por revisar: 409 questions-to-review', async () => {
    const fake = await withHeader({ toReview: 1 });

    await expect(approveQuestionnaire(ana, QNR, fake.deps)).rejects.toMatchObject({
      status: 409,
      code: 'questions-to-review',
    });
  });

  it('mientras se responde: 409 questionnaire-not-ready', async () => {
    const fake = await withHeader({ status: 'ANSWERING', done: 1 });

    await expect(approveQuestionnaire(ana, QNR, fake.deps)).rejects.toMatchObject({
      status: 409,
      code: 'questionnaire-not-ready',
    });
  });

  it('el de otra empresa: 404, y no se aprueba', async () => {
    const fake = await withHeader({});

    await expect(approveQuestionnaire(beto, QNR, fake.deps)).rejects.toMatchObject({
      status: 404,
      code: 'questionnaire-not-found',
    });
    await expect(
      fake.deps.getQuestionnaire({ companyId: 'acme', questionnaireId: QNR }),
    ).resolves.toMatchObject({ status: 'READY' });
  });

  it('el motivo de un "no" se decide con lectura fuerte (pudo cambiar hace un momento)', async () => {
    const fake = await withHeader({ toReview: 1 });

    await approveQuestionnaire(ana, QNR, fake.deps).catch(() => undefined);

    expect(fake.consistentReads).toEqual(['questionnaire']);
  });
});
