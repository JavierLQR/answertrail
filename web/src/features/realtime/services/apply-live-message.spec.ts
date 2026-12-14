import type {
  DocumentList,
  QuestionnaireDetail,
  QuestionnaireList,
  QuestionnaireView,
} from '@answertrail/contracts';
import { type InfiniteData, QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import {
  DOCUMENTS_KEY,
  liveProgressKey,
  QUESTIONNAIRES_KEY,
  questionnaireKey,
  USAGE_KEY,
} from '@/lib/query-keys';

import { handleLiveData } from './apply-live-message';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const document = {
  id: DOC,
  fileName: 'politica.pdf',
  size: 1234,
  status: 'INDEXING' as const,
  pages: 3,
  failureReason: null,
  createdAt: '2026-12-13T12:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
};
const header: QuestionnaireView = {
  id: QNR,
  fileName: 'seguridad.xlsx',
  size: 99,
  format: 'xlsx',
  status: 'ANSWERING',
  total: 2,
  done: 0,
  toReview: 0,
  failureReason: null,
  createdAt: '2026-12-13T12:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
};
const question = (id: string) => ({
  id,
  row: Number(id) + 1,
  text: `Pregunta ${id}`,
  status: 'PENDING' as const,
  answer: null,
  citations: [],
  reason: null,
  nextAttemptAt: null,
  reviewedBy: null,
  reviewedAt: null,
});
const pages = <T>(items: T[]) => ({
  pages: [{ items, nextCursor: null }],
  pageParams: [undefined],
});

function client() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(DOCUMENTS_KEY, pages([document]));
  queryClient.setQueryData(QUESTIONNAIRES_KEY, pages([header]));
  queryClient.setQueryData<QuestionnaireDetail>(questionnaireKey(QNR), {
    questionnaire: header,
    questions: [question('0001'), question('0002')],
  });
  return queryClient;
}
const documents = (c: QueryClient) =>
  c.getQueryData<InfiniteData<DocumentList>>(DOCUMENTS_KEY)!.pages[0]!.items;
const listed = (c: QueryClient) =>
  c.getQueryData<InfiniteData<QuestionnaireList>>(QUESTIONNAIRES_KEY)!.pages[0]!.items[0]!;
const detail = (c: QueryClient) => c.getQueryData<QuestionnaireDetail>(questionnaireKey(QNR))!;

describe('handleLiveData (un aviso de Pusher → la caché de TanStack Query)', () => {
  it('documento: el estado y el motivo en la lista, sin volver a pedir nada', () => {
    const c = client();

    const refetch = handleLiveData(c, {
      kind: 'document',
      documentId: DOC,
      status: 'FAILED',
      reason: 'la IA no está configurada',
    });

    expect(documents(c)[0]).toMatchObject({
      status: 'FAILED',
      failureReason: 'la IA no está configurada',
    });
    expect(refetch).toEqual([]);
  });

  it('un documento que no está en la lista (lo subió otra pestaña): vuelve a pedir la lista', () => {
    const c = client();

    expect(
      handleLiveData(c, {
        kind: 'document',
        documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VA',
        status: 'READY',
      }),
    ).toEqual([DOCUMENTS_KEY]);
  });

  it('el porcentaje de indexado va a su clave, y se borra al terminar', () => {
    const c = client();

    handleLiveData(c, {
      kind: 'document',
      documentId: DOC,
      status: 'INDEXING',
      done: 10,
      total: 25,
    });
    expect(c.getQueryData(liveProgressKey(DOC))).toEqual({ done: 10, total: 25 });

    handleLiveData(c, { kind: 'document', documentId: DOC, status: 'READY' });
    expect(c.getQueryData(liveProgressKey(DOC))).toBeUndefined();
    expect(documents(c)[0]).toMatchObject({ status: 'READY' });
  });

  it('una pregunta respondida suma una vez, también si el aviso llega dos veces', () => {
    const c = client();
    const answered = {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0001',
      status: 'TO_REVIEW',
    };

    expect(handleLiveData(c, answered)).toEqual([questionnaireKey(QNR)]); // el texto, con el GET
    expect(handleLiveData(c, answered)).toEqual([]);

    expect(detail(c).questions[0]).toMatchObject({ status: 'TO_REVIEW' });
    expect(detail(c).questionnaire).toMatchObject({ done: 1, toReview: 1 });
    expect(listed(c)).toMatchObject({ done: 1, toReview: 1 });
  });

  it('una pregunta en espera: WAITING con su hora, sin sumar', () => {
    const c = client();

    handleLiveData(c, {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0002',
      status: 'WAITING',
      nextAttemptAt: '2026-12-13T13:00:00.000Z',
    });

    expect(detail(c).questions[1]).toMatchObject({
      status: 'WAITING',
      nextAttemptAt: '2026-12-13T13:00:00.000Z',
    });
    expect(detail(c).questionnaire.done).toBe(0);
  });

  it('cuestionario listo: su estado en la lista y en la página, y vuelve a pedir la página', () => {
    const c = client();

    expect(
      handleLiveData(c, {
        kind: 'questionnaire',
        questionnaireId: QNR,
        status: 'READY',
        toReview: 1,
      }),
    ).toEqual([questionnaireKey(QNR)]);
    expect(listed(c)).toMatchObject({ status: 'READY', toReview: 1 });
    expect(detail(c).questionnaire).toMatchObject({ status: 'READY', toReview: 1 });
  });

  it('el uso del mes pasó del 80 %: vuelve a pedir el uso (la página del plan lo enseña)', () => {
    expect(handleLiveData(client(), { kind: 'usage', used: 40, limit: 50 })).toEqual([USAGE_KEY]);
  });

  it('leído → esperando cupo → sin cupo → (reintento) esperando cupo, en la lista y en su página', () => {
    const c = client();
    const parsing = { ...header, status: 'PARSING' as const };
    c.setQueryData(QUESTIONNAIRES_KEY, pages([parsing]));
    c.setQueryData<QuestionnaireDetail>(questionnaireKey(QNR), {
      questionnaire: parsing,
      questions: [],
    });
    const status = (s: 'SUBMITTED' | 'NO_QUOTA') =>
      handleLiveData(c, { kind: 'questionnaire', questionnaireId: QNR, status: s });
    status('SUBMITTED');
    expect(listed(c)).toMatchObject({ status: 'SUBMITTED' });
    status('NO_QUOTA');
    expect(listed(c)).toMatchObject({ status: 'NO_QUOTA' });
    expect(detail(c).questionnaire).toMatchObject({ status: 'NO_QUOTA' });
    // Mismo rango: tras reintentar, el último aviso manda.
    status('SUBMITTED');
    expect(detail(c).questionnaire).toMatchObject({ status: 'SUBMITTED' });
  });

  it('un aviso que no cumple el contrato (u otra versión) se ignora', () => {
    const c = client();
    const before = JSON.stringify(
      c
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    );

    expect(handleLiveData(c, { kind: 'document', documentId: DOC, status: 'BORRADO' })).toEqual([]);
    expect(handleLiveData(c, 'no soy un objeto')).toEqual([]);

    expect(
      JSON.stringify(
        c
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
      ),
    ).toBe(before);
  });

  it('un aviso atrasado no hace retroceder un documento ya listo (ni le pone avance)', () => {
    const c = client();
    handleLiveData(c, { kind: 'document', documentId: DOC, status: 'READY' });

    const refetch = handleLiveData(c, {
      kind: 'document',
      documentId: DOC,
      status: 'INDEXING',
      done: 25,
      total: 25,
    });

    expect(documents(c)[0]).toMatchObject({ status: 'READY' });
    expect(c.getQueryData(liveProgressKey(DOC))).toBeUndefined();
    expect(refetch).toEqual([]);
  });

  it('un QuestionDelayed atrasado no devuelve a "esperando" una pregunta con resultado', () => {
    const c = client();
    handleLiveData(c, {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0001',
      status: 'ANSWERED',
    });

    handleLiveData(c, {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0001',
      status: 'WAITING',
      nextAttemptAt: '2026-12-13T13:00:00.000Z',
    });

    expect(detail(c).questions[0]).toMatchObject({ status: 'ANSWERED', nextAttemptAt: null });
  });

  it('un QuestionnaireParsed atrasado no devuelve a "Respondiendo" uno ya listo', () => {
    const c = client();
    handleLiveData(c, {
      kind: 'questionnaire',
      questionnaireId: QNR,
      status: 'READY',
      toReview: 1,
    });

    handleLiveData(c, {
      kind: 'questionnaire',
      questionnaireId: QNR,
      status: 'ANSWERING',
      total: 2,
    });

    expect(listed(c)).toMatchObject({ status: 'READY' });
    expect(detail(c).questionnaire).toMatchObject({ status: 'READY' });
  });

  it('si el aviso de listo adelanta a una respuesta, esa respuesta ya no suma: el de listo trajo los totales', () => {
    const c = client();
    handleLiveData(c, {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0001',
      status: 'TO_REVIEW',
    });
    handleLiveData(c, {
      kind: 'questionnaire',
      questionnaireId: QNR,
      status: 'READY',
      toReview: 1,
    });

    handleLiveData(c, {
      kind: 'question',
      questionnaireId: QNR,
      questionId: '0002',
      status: 'ANSWERED',
    });

    expect(detail(c).questions[1]).toMatchObject({ status: 'ANSWERED' });
    expect(detail(c).questionnaire).toMatchObject({ done: 2, toReview: 1 });
    expect(listed(c)).toMatchObject({ done: 2, toReview: 1 });
  });
});
