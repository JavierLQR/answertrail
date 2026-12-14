import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { parseQuestionnaire } from './parse-questionnaire';
import { handleQuota } from './quota';
import { getQuestionnaire } from './questionnaires';
import { questionnaireFile } from './keys';
import { xlsxWith } from './test-files';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const ref = { companyId: 'acme', questionnaireId: QNR };

/** Un cuestionario leído (SUBMITTED, dos preguntas retenidas), como lo deja el parser. */
async function submitted() {
  const fake = fakeDeps();
  await fake.deps.createQuestionnaire({
    ...ref,
    fileName: 'seguridad.xlsx',
    size: 1,
    format: 'xlsx',
    status: 'PENDING',
    total: 0,
    done: 0,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T12:00:00.000Z',
  });
  fake.files.set(questionnaireFile(ref, 'xlsx'), await xlsxWith([['¿MFA?'], ['¿Copias?']]));
  await parseQuestionnaire(ref, 'xlsx', fake.deps);
  return fake;
}

function quota<T extends 'QuotaReserved' | 'QuotaRejected'>(type: T, companyId = 'acme') {
  return {
    type,
    eventId: `ev-${type}`,
    occurredAt: '2026-12-13T12:00:05.000Z',
    companyId,
    actorId: 'u_ana',
    correlationId: 'c-1',
    version: 1 as const,
    data:
      type === 'QuotaReserved'
        ? { questionnaireId: QNR, questions: 2 }
        : { questionnaireId: QNR, questions: 2, available: 0 },
  } as ReceivedEvent<T>;
}
const statuses = async (fake: Awaited<ReturnType<typeof submitted>>) => ({
  header: (await fake.deps.getQuestionnaire(ref))?.status,
  questions: (await fake.deps.getQuestions(QNR)).map((q) => q.status),
});

describe('el consumer quota de questionnaires (la saga)', () => {
  it('QuotaReserved: la cabecera a ANSWERING y sus preguntas a PENDING (salen a responderse)', async () => {
    const fake = await submitted();
    await expect(handleQuota(quota('QuotaReserved'), fake.deps)).resolves.toBe('released');
    await expect(statuses(fake)).resolves.toEqual({
      header: 'ANSWERING',
      questions: ['PENDING', 'PENDING'],
    });
  });

  it('QuotaReserved repetido (o tras quedarse a medias): termina de soltar y no cambia nada más', async () => {
    const fake = await submitted();
    await handleQuota(quota('QuotaReserved'), fake.deps);
    await expect(handleQuota(quota('QuotaReserved'), fake.deps)).resolves.toBe('released');
    await expect(statuses(fake)).resolves.toEqual({
      header: 'ANSWERING',
      questions: ['PENDING', 'PENDING'],
    });
  });

  it('QuotaRejected: NO_QUOTA, y sus preguntas siguen retenidas', async () => {
    const fake = await submitted();
    await expect(handleQuota(quota('QuotaRejected'), fake.deps)).resolves.toBe('blocked');
    await expect(statuses(fake)).resolves.toEqual({
      header: 'NO_QUOTA',
      questions: ['HELD', 'HELD'],
    });
  });

  it('QuotaRejected guarda cuántas quedaban: la página dice cuántas faltan', async () => {
    const fake = await submitted();
    const rejected = quota('QuotaRejected');
    rejected.data = { questionnaireId: QNR, questions: 2, available: 1 };
    await handleQuota(rejected, fake.deps);
    const detail = await getQuestionnaire(
      { userId: 'u_ana', companyId: 'acme', role: 'member' },
      QNR,
      fake.deps,
    );
    expect(detail.questionnaire).toMatchObject({ status: 'NO_QUOTA', quotaAvailable: 1 });
  });

  it('un QuotaReserved que encuentra la cabecera ya sin cupo (un rechazo de antes, a la vez): no suelta nada', async () => {
    const fake = await submitted();
    // Entre leer la cabecera y empezar, un QuotaRejected de antes la deja sin cupo.
    fake.deps.startAnswering = async (r) => {
      await fake.deps.blockQuestionnaire(r, 0);
      return false;
    };
    await expect(handleQuota(quota('QuotaReserved'), fake.deps)).resolves.toBe('skipped');
    await expect(statuses(fake)).resolves.toEqual({
      header: 'NO_QUOTA',
      questions: ['HELD', 'HELD'],
    });
  });

  it('de otra empresa (o que ya no existe): no toca nada', async () => {
    const fake = await submitted();
    await expect(handleQuota(quota('QuotaReserved', 'globex'), fake.deps)).resolves.toBe('skipped');
    await expect(handleQuota(quota('QuotaRejected', 'globex'), fake.deps)).resolves.toBe('skipped');
    await expect(statuses(fake)).resolves.toEqual({
      header: 'SUBMITTED',
      questions: ['HELD', 'HELD'],
    });
  });
});
