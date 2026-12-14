import type { DocumentView, QuestionnaireDetail, QuestionnaireView } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { keepDocumentsAhead, keepQuestionnaireAhead, keepQuestionnairesAhead } from './monotonic';

const pages = <T>(items: T[]) => ({
  pages: [{ items, nextCursor: null }],
  pageParams: [undefined],
});
const doc = (id: string, status: DocumentView['status']): DocumentView => ({
  id,
  fileName: `${id}.pdf`,
  size: 1,
  status,
  pages: null,
  failureReason: null,
  createdAt: '2026-12-13T12:00:00.000Z',
});
const header = (overrides: Partial<QuestionnaireView> = {}): QuestionnaireView => ({
  id: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  fileName: 'a.xlsx',
  size: 1,
  format: 'xlsx',
  status: 'ANSWERING',
  total: 2,
  done: 0,
  toReview: 0,
  failureReason: null,
  createdAt: '2026-12-13T12:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
  ...overrides,
});
const question = (id: string, status: QuestionnaireDetail['questions'][number]['status']) => ({
  id,
  row: 2,
  text: id,
  status,
  answer: status === 'ANSWERED' ? 'Sí' : null,
  citations: [],
  reason: null,
  nextAttemptAt: null,
  reviewedBy: null,
  reviewedAt: null,
});

describe('los GET no hacen retroceder lo que trajeron los avisos', () => {
  it('documentos: una fila ya lista no vuelve a "Indexando" por un GET más viejo; lo demás, lo nuevo', () => {
    const before = pages([doc('d_1', 'READY'), doc('d_2', 'EXTRACTING')]);
    const fetched = pages([doc('d_1', 'INDEXING'), doc('d_2', 'INDEXING'), doc('d_3', 'PENDING')]);

    const merged = keepDocumentsAhead(before, fetched);

    expect(merged.pages[0]!.items.map((d) => [d.id, d.status])).toEqual([
      ['d_1', 'READY'],
      ['d_2', 'INDEXING'],
      ['d_3', 'PENDING'],
    ]);
  });

  it('un cuestionario: pregunta a pregunta gana la más avanzada, y el contador sale de ellas', () => {
    const before: QuestionnaireDetail = {
      questionnaire: header({ done: 1, toReview: 1 }),
      questions: [question('0001', 'TO_REVIEW'), question('0002', 'PENDING')],
    };
    const fetched: QuestionnaireDetail = {
      questionnaire: header({ done: 1, toReview: 0 }),
      questions: [question('0001', 'PENDING'), question('0002', 'ANSWERED')],
    };

    const merged = keepQuestionnaireAhead(before, fetched);

    expect(merged.questions.map((q) => [q.id, q.status, q.answer])).toEqual([
      ['0001', 'TO_REVIEW', null],
      ['0002', 'ANSWERED', 'Sí'],
    ]);
    expect(merged.questionnaire).toMatchObject({ status: 'ANSWERING', done: 2, toReview: 1 });
  });

  it('un cuestionario ya listo no vuelve a "Respondiendo" por un GET más viejo', () => {
    const before: QuestionnaireDetail = {
      questionnaire: header({ status: 'READY', done: 2 }),
      questions: [],
    };
    const fetched: QuestionnaireDetail = {
      questionnaire: header({ status: 'ANSWERING', done: 1 }),
      questions: [],
    };

    expect(keepQuestionnaireAhead(before, fetched).questionnaire).toMatchObject({
      status: 'READY',
      done: 2,
    });
  });

  it('"sin cupo" y "esperando cupo" van a la par: un reintento vuelve a esperar, y un GET más nuevo manda', () => {
    const noQuota: QuestionnaireDetail = {
      questionnaire: header({ status: 'NO_QUOTA', done: 0 }),
      questions: [],
    };
    const retried: QuestionnaireDetail = {
      questionnaire: header({ status: 'SUBMITTED', done: 0 }),
      questions: [],
    };
    expect(keepQuestionnaireAhead(noQuota, retried).questionnaire.status).toBe('SUBMITTED');
    expect(keepQuestionnaireAhead(retried, noQuota).questionnaire.status).toBe('NO_QUOTA');
    // Pero una vez respondiendo, un GET viejo "esperando cupo" no lo devuelve atrás.
    const answering: QuestionnaireDetail = {
      questionnaire: header({ status: 'ANSWERING', done: 0 }),
      questions: [],
    };
    expect(keepQuestionnaireAhead(answering, retried).questionnaire.status).toBe('ANSWERING');
  });

  it('la lista de cuestionarios: el estado no retrocede, y "hechas" no baja mientras se responde', () => {
    const before = pages([header({ done: 2, total: 3 }), header({ id: 'q_2', status: 'READY' })]);
    const fetched = pages([
      header({ done: 1, total: 3 }),
      header({ id: 'q_2', status: 'ANSWERING' }),
    ]);

    const merged = keepQuestionnairesAhead(before, fetched);

    expect(merged.pages[0]!.items.map((q) => [q.status, q.done])).toEqual([
      ['ANSWERING', 2],
      ['READY', 0],
    ]);
  });

  it('dos copias revisadas: gana la revisión más nueva (un GET en vuelo no deshace una corrección)', () => {
    const reviewed = (answer: string, reviewedAt: string) => ({
      ...question('0001', 'REVIEWED'),
      answer,
      reviewedBy: 'u_ana',
      reviewedAt,
    });
    const before: QuestionnaireDetail = {
      questionnaire: header({ status: 'READY', done: 1 }),
      questions: [reviewed('Sí, siempre.', '2026-12-13T12:05:00.000Z')],
    };
    const fetched: QuestionnaireDetail = {
      questionnaire: header({ status: 'READY', done: 1 }),
      questions: [reviewed('Sí.', '2026-12-13T12:00:00.000Z')],
    };

    expect(keepQuestionnaireAhead(before, fetched).questions[0]).toMatchObject({
      answer: 'Sí, siempre.',
    });
  });
});
