import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { questionAnswered, questionDelayed } from './results';
import type { QuestionnaireRecord } from './types';

const id = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const ref = { companyId: 'acme', questionnaireId: id };
const citation = {
  documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  documentName: 'politica.pdf',
  page: 3,
};

/** Un cuestionario en ANSWERING con dos preguntas. */
async function answering() {
  const fake = fakeDeps();
  const record: QuestionnaireRecord = {
    ...ref,
    fileName: 'seguridad.xlsx',
    size: 1234,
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
  ]);
  // La saga: espera cupo, hay cupo y sus preguntas salen a responderse.
  await fake.deps.submitQuestionnaire(ref, 2);
  await fake.deps.startAnswering(ref);
  await fake.deps.releaseQuestions(ref);
  return fake;
}

const envelope = {
  eventId: 'e-1',
  occurredAt: '2026-12-13T12:01:00.000Z',
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  version: 1 as const,
};
const answered = (
  questionId: string,
  status: 'ANSWERED' | 'TO_REVIEW' = 'ANSWERED',
): ReceivedEvent<'QuestionAnswered'> => ({
  ...envelope,
  type: 'QuestionAnswered',
  data: {
    questionnaireId: id,
    questionId,
    status,
    answer: status === 'ANSWERED' ? 'Sí' : '',
    citations: status === 'ANSWERED' ? [citation] : [],
    reason: status === 'TO_REVIEW' ? 'sin evidencia en tus documentos' : undefined,
    tokens: 900,
  },
});

describe('results', () => {
  it('QuestionAnswered guarda la respuesta y suma; la última cierra el cuestionario', async () => {
    const fake = await answering();

    await questionAnswered(answered('0001'), fake.deps);
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({
      status: 'ANSWERING',
      done: 1,
    });

    await questionAnswered(answered('0002', 'TO_REVIEW'), fake.deps);
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({
      status: 'READY',
      done: 2,
      toReview: 1,
    });
    const [first, second] = await fake.deps.getQuestions(id);
    expect(first).toMatchObject({ status: 'ANSWERED', answer: 'Sí', citations: [citation] });
    expect(second).toMatchObject({
      status: 'TO_REVIEW',
      reason: 'sin evidencia en tus documentos',
    });
  });

  it('repetido no suma dos veces, pero cierra si la primera vez se cayó antes de cerrar', async () => {
    const fake = await answering();
    await questionAnswered(answered('0001'), fake.deps);
    // La primera entrega de la 0002 guardó la respuesta y se cayó antes de markReadyIfDone.
    await fake.deps.recordAnswer(ref, '0002', { status: 'ANSWERED', answer: 'Sí', citations: [] });

    await questionAnswered(answered('0002'), fake.deps);

    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({
      status: 'READY',
      done: 2,
    });
  });

  it('QuestionDelayed: la pregunta espera, sin tocar el contador', async () => {
    const fake = await answering();

    await questionDelayed(
      {
        ...envelope,
        type: 'QuestionDelayed',
        data: {
          questionnaireId: id,
          questionId: '0001',
          reason: 'se acabó la cuota diaria de la IA',
          nextAttemptAt: '2026-12-13T13:01:00.000Z',
        },
      },
      fake.deps,
    );

    const [first] = await fake.deps.getQuestions(id);
    expect(first).toMatchObject({ status: 'WAITING', nextAttemptAt: '2026-12-13T13:01:00.000Z' });
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({ done: 0 });
  });
});
