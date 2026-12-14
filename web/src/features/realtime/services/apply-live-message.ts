// Un aviso en vivo → la caché de TanStack Query. Los avisos son delgados (qué cambió): se aplican a lo
// que ya está en caché, y lo que no se puede deducir de ellos (el texto de una respuesta, una fila
// nueva) se vuelve a pedir con el GET de siempre. Devuelve qué hay que volver a pedir. Los avisos
// llegan sin orden garantizado: uno atrasado no hace retroceder nada (ver lib/monotonic).
import {
  type DocumentView,
  LiveMessage,
  type QuestionnaireDetail,
  type QuestionnaireView,
} from '@answertrail/contracts';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

import { documentRank, hasResult, questionnaireRank, questionRank } from '@/lib/monotonic';
import {
  DOCUMENTS_KEY,
  liveProgressKey,
  QUESTIONNAIRES_KEY,
  questionnaireKey,
  USAGE_KEY,
} from '@/lib/query-keys';

type Paged<T> = InfiniteData<{ items: T[]; nextCursor: string | null }>;

/** Valida el aviso (viene de fuera) y lo aplica; uno que no cumple el contrato se ignora. */
export function handleLiveData(client: QueryClient, data: unknown): QueryKey[] {
  const parsed = LiveMessage.safeParse(data);
  if (!parsed.success) return [];
  const message = parsed.data;
  switch (message.kind) {
    case 'document':
      return applyDocument(client, message);
    case 'questionnaire':
      return applyQuestionnaire(client, message);
    case 'question':
      return applyQuestion(client, message);
    case 'usage':
      return [USAGE_KEY]; // pasó del 80 %: el uso se vuelve a pedir
  }
}

type Message<K extends LiveMessage['kind']> = Extract<LiveMessage, { kind: K }>;

/** El ítem con ese id de una lista paginada en caché, si está. */
function findListed<T extends { id: string }>(client: QueryClient, key: QueryKey, id: string) {
  return client
    .getQueryData<Paged<T>>(key)
    ?.pages.flatMap((page) => page.items)
    .find((item) => item.id === id);
}

/** Cambia el ítem con ese id de una lista paginada en caché. false si no estaba. */
function patchListed<T extends { id: string }>(
  client: QueryClient,
  key: QueryKey,
  id: string,
  patch: (item: T) => T,
): boolean {
  let found = false;
  client.setQueryData<Paged<T>>(
    key,
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => {
            if (item.id !== id) return item;
            found = true;
            return patch(item);
          }),
        })),
      },
  );
  return found;
}

function applyDocument(client: QueryClient, message: Message<'document'>): QueryKey[] {
  const { documentId, status, done, total, waitingUntil, reason } = message;
  const cached = findListed<DocumentView>(client, DOCUMENTS_KEY, documentId);
  if (cached && documentRank(cached.status) > documentRank(status)) return []; // atrasado
  if (done !== undefined && total !== undefined) {
    client.setQueryData(liveProgressKey(documentId), {
      done,
      total,
      ...(waitingUntil && { waitingUntil }),
    });
  }
  if (status === 'READY' || status === 'FAILED') {
    client.removeQueries({ queryKey: liveProgressKey(documentId), exact: true });
  }
  const listed = patchListed<DocumentView>(client, DOCUMENTS_KEY, documentId, (document) => ({
    ...document,
    status,
    failureReason: reason ?? document.failureReason,
  }));
  return listed ? [] : [DOCUMENTS_KEY]; // no estaba: la subió otra pestaña, o la lista no está
}

function applyQuestionnaire(client: QueryClient, message: Message<'questionnaire'>): QueryKey[] {
  const { questionnaireId, status, total, toReview, reason } = message;
  const ahead = (questionnaire: QuestionnaireView) =>
    questionnaireRank(questionnaire.status) > questionnaireRank(status); // el aviso llega atrasado
  const patch = (questionnaire: QuestionnaireView): QuestionnaireView =>
    ahead(questionnaire)
      ? questionnaire
      : {
          ...questionnaire,
          status,
          ...(total !== undefined && { total }),
          ...(toReview !== undefined && { toReview }),
          ...(status === 'READY' && { done: questionnaire.total }),
          failureReason: reason ?? questionnaire.failureReason,
        };
  const listed = patchListed(client, QUESTIONNAIRES_KEY, questionnaireId, patch);
  const key = questionnaireKey(questionnaireId);
  const detail = client.getQueryData<QuestionnaireDetail>(key);
  if (detail && ahead(detail.questionnaire)) return listed ? [] : [QUESTIONNAIRES_KEY];
  client.setQueryData<QuestionnaireDetail>(
    key,
    (data) => data && { ...data, questionnaire: patch(data.questionnaire) },
  );
  // Leídas las preguntas, o terminado, la página trae lo grande con su GET.
  return [...(listed ? [] : [QUESTIONNAIRES_KEY]), key];
}

function applyQuestion(client: QueryClient, message: Message<'question'>): QueryKey[] {
  const { questionnaireId, questionId, status, nextAttemptAt } = message;
  const key = questionnaireKey(questionnaireId);
  const detail = client.getQueryData<QuestionnaireDetail>(key);
  const before = detail?.questions.find((question) => question.id === questionId);
  // Sin la pregunta en caché no se sabe si ya contaba: mejor pedirlo que contar dos veces.
  if (!before) return detail ? [key] : [QUESTIONNAIRES_KEY];
  if (questionRank(before.status) > questionRank(status)) return []; // atrasado
  if (before.status === status && before.nextAttemptAt === (nextAttemptAt ?? null)) return []; // repetido

  // Pasa a tener resultado: suma una al contador (y a revisión, si va a revisión). Solo mientras se
  // responde: si el aviso de "listo" llegó antes, ya trajo los totales.
  const counts =
    detail!.questionnaire.status === 'ANSWERING' && !hasResult(before.status) && hasResult(status);
  const count = (questionnaire: QuestionnaireView): QuestionnaireView =>
    counts
      ? {
          ...questionnaire,
          done: questionnaire.done + 1,
          toReview: questionnaire.toReview + (status === 'TO_REVIEW' ? 1 : 0),
        }
      : questionnaire;
  client.setQueryData<QuestionnaireDetail>(
    key,
    (data) =>
      data && {
        questionnaire: count(data.questionnaire),
        questions: data.questions.map((question) =>
          question.id === questionId
            ? { ...question, status, nextAttemptAt: nextAttemptAt ?? null }
            : question,
        ),
      },
  );
  patchListed(client, QUESTIONNAIRES_KEY, questionnaireId, count);
  // El texto de la respuesta no viene en el aviso: llega con el GET.
  return counts ? [key] : [];
}
