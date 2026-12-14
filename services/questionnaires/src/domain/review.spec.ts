import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { reviewQuestion } from './questionnaires';
import type { QuestionnaireRecord } from './types';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const ref = { companyId: 'acme', questionnaireId: QNR };
const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'member' };
const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'member' };
const beto2: Principal = { userId: 'u_beto', companyId: 'acme', role: 'member' };

/** Un cuestionario listo: 0001 respondida, 0002 por revisar (con borrador) y 0003 sin resultado. */
async function ready(status: QuestionnaireRecord['status'] = 'READY') {
  const fake = fakeDeps();
  const record: QuestionnaireRecord = {
    ...ref,
    fileName: 'a.xlsx',
    size: 1,
    format: 'xlsx',
    status: 'PARSING',
    total: 0,
    done: 0,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T12:00:00.000Z',
  };
  await fake.deps.createQuestionnaire(record);
  await fake.deps.saveQuestions(record, [
    { row: 2, text: '¿MFA?' },
    { row: 3, text: '¿Copias?' },
    { row: 4, text: '¿Cifrado?' },
  ]);
  await fake.deps.submitQuestionnaire(ref, 3);
  await fake.deps.startAnswering(ref);
  await fake.deps.releaseQuestions(ref);
  await fake.deps.recordAnswer(ref, '0001', { status: 'ANSWERED', answer: 'Sí', citations: [] });
  await fake.deps.recordAnswer(ref, '0002', {
    status: 'TO_REVIEW',
    answer: 'Creo que sí',
    citations: [],
    reason: 'la respuesta no cita ningún documento',
  });
  fake.questionnaires.get(`acme/${QNR}`)!.status = status;
  return fake;
}

describe('reviewQuestion (corregir o aceptar)', () => {
  it('corregir una por revisar: REVIEWED con la respuesta, quién y cuándo, sin motivo; toReview baja', async () => {
    const fake = await ready();

    const view = await reviewQuestion(
      ana,
      QNR,
      '0002',
      { answer: 'Sí, con AES-256.', basedOn: null },
      fake.deps,
    );

    expect(view).toMatchObject({
      id: '0002',
      status: 'REVIEWED',
      answer: 'Sí, con AES-256.',
      reason: null,
      reviewedBy: 'u_ana',
      reviewedAt: '2026-12-13T12:00:00.000Z',
    });
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({ toReview: 0 });
  });

  it('aceptar una respondida, o volver a corregir una revisada: REVIEWED sin tocar toReview', async () => {
    const fake = await ready();

    const accepted = await reviewQuestion(
      ana,
      QNR,
      '0001',
      { answer: 'Sí', basedOn: null },
      fake.deps,
    );
    await reviewQuestion(
      ana,
      QNR,
      '0001',
      { answer: 'Sí, siempre.', basedOn: accepted.reviewedAt },
      fake.deps,
    );

    const [first] = await fake.deps.getQuestions(QNR);
    expect(first).toMatchObject({ status: 'REVIEWED', answer: 'Sí, siempre.' });
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({ toReview: 1 });
  });

  it('una sin resultado, una que no existe o la de otra empresa: 404 question-not-found', async () => {
    const fake = await ready('ANSWERING');

    for (const [user, questionId] of [
      [ana, '0003'],
      [ana, '0099'],
      [beto, '0002'],
    ] as const) {
      await expect(
        reviewQuestion(user, QNR, questionId, { answer: 'x', basedOn: null }, fake.deps),
      ).rejects.toMatchObject({ status: 404, code: 'question-not-found' });
    }
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({ toReview: 1 });
  });

  it('un cuestionario ya aprobado: 409 questionnaire-approved', async () => {
    const fake = await ready('APPROVED');

    await expect(
      reviewQuestion(ana, QNR, '0002', { answer: 'Sí', basedOn: null }, fake.deps),
    ).rejects.toMatchObject({ status: 409, code: 'questionnaire-approved' });
  });

  it('basada en una versión vieja (otra persona la corrigió después de cargar la página): 409, y no se pisa', async () => {
    const fake = await ready();
    await reviewQuestion(
      ana,
      QNR,
      '0002',
      { answer: 'Sí, MFA obligatorio.', basedOn: null },
      fake.deps,
    );

    // Beto tenía la página de antes: acepta el borrador de la IA sobre una pregunta ya corregida.
    await expect(
      reviewQuestion(beto2, QNR, '0002', { answer: 'Creo que sí', basedOn: null }, fake.deps),
    ).rejects.toMatchObject({ status: 409, code: 'question-changed' });

    const [, second] = await fake.deps.getQuestions(QNR);
    expect(second).toMatchObject({ answer: 'Sí, MFA obligatorio.', reviewedBy: 'u_ana' });
  });

  it('aprobado y además sobre una versión vieja: gana questionnaire-approved, que es lo que importa', async () => {
    const fake = await ready();
    await reviewQuestion(ana, QNR, '0001', { answer: 'Sí', basedOn: null }, fake.deps);
    fake.questionnaires.get(`acme/${QNR}`)!.status = 'APPROVED';

    await expect(
      reviewQuestion(ana, QNR, '0001', { answer: 'Otra', basedOn: null }, fake.deps),
    ).rejects.toMatchObject({ status: 409, code: 'questionnaire-approved' });
  });
});
