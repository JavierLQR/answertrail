// Los estados solo avanzan. Los avisos en vivo llegan sin orden garantizado (EventBridge y SQS no lo
// prometen) y un GET puede traer datos de antes del último aviso: nada de eso debe hacer retroceder lo
// que la caché ya sabe. Aquí están los rangos de cada estado y cómo juntar lo nuevo con lo que había.
import type {
  DocumentView,
  QuestionnaireDetail,
  QuestionnaireView,
  QuestionView,
} from '@answertrail/contracts';
import type { InfiniteData } from '@tanstack/react-query';

const DOCUMENT_RANK: Record<DocumentView['status'], number> = {
  PENDING: 0,
  EXTRACTING: 1,
  INDEXING: 2,
  READY: 3,
  FAILED: 3,
};
// "Esperando cupo" y "sin cupo" van a la par: tras comprar el paquete, reintentar vuelve a esperar.
const QUESTIONNAIRE_RANK: Record<QuestionnaireView['status'], number> = {
  PENDING: 0,
  PARSING: 1,
  SUBMITTED: 2,
  NO_QUOTA: 2,
  ANSWERING: 3,
  READY: 4,
  FAILED: 4,
  APPROVED: 5,
};
const QUESTION_RANK: Record<QuestionView['status'], number> = {
  HELD: 0,
  PENDING: 0,
  WAITING: 0,
  ANSWERED: 1,
  TO_REVIEW: 1,
  REVIEWED: 2,
};

export const documentRank = (status: DocumentView['status']) => DOCUMENT_RANK[status];
export const questionnaireRank = (status: QuestionnaireView['status']) =>
  QUESTIONNAIRE_RANK[status];
export const questionRank = (status: QuestionView['status']) => QUESTION_RANK[status];
/** Una pregunta "tiene resultado" (cuenta en el contador) desde ANSWERED o TO_REVIEW. */
export const hasResult = (status: QuestionView['status']) => QUESTION_RANK[status] > 0;

type Paged<T> = InfiniteData<{ items: T[]; nextCursor: string | null }>;

/** Lo que trae el GET, salvo las filas que la caché ya tenía más avanzadas. */
function keepAhead<T extends { id: string }>(
  before: unknown,
  fetched: Paged<T>,
  pick: (old: T, fresh: T) => T,
): Paged<T> {
  const known = new Map(
    ((before as Paged<T> | undefined)?.pages ?? []).flatMap((page) =>
      page.items.map((item) => [item.id, item] as const),
    ),
  );
  return {
    ...fetched,
    pages: fetched.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => {
        const old = known.get(item.id);
        return old ? pick(old, item) : item;
      }),
    })),
  };
}

export const keepDocumentsAhead = (before: unknown, fetched: Paged<DocumentView>) =>
  keepAhead(before, fetched, (old, fresh) =>
    DOCUMENT_RANK[old.status] > DOCUMENT_RANK[fresh.status] ? old : fresh,
  );

export const keepQuestionnairesAhead = (before: unknown, fetched: Paged<QuestionnaireView>) =>
  keepAhead(before, fetched, (old, fresh) => {
    if (QUESTIONNAIRE_RANK[old.status] > QUESTIONNAIRE_RANK[fresh.status]) return old;
    // Mientras se responde, "hechas" solo sube.
    if (old.status === 'ANSWERING' && fresh.status === 'ANSWERING') {
      return { ...fresh, done: Math.max(old.done, fresh.done) };
    }
    return fresh;
  });

/** Pregunta a pregunta gana la más avanzada, y el contador sale de las preguntas (así cuadra). */
export function keepQuestionnaireAhead(
  before: unknown,
  fetched: QuestionnaireDetail,
): QuestionnaireDetail {
  const old = before as QuestionnaireDetail | undefined;
  if (!old) return fetched;
  const known = new Map(old.questions.map((question) => [question.id, question]));
  const questions = fetched.questions.map((question) => {
    const previous = known.get(question.id);
    if (!previous) return question;
    if (QUESTION_RANK[previous.status] > QUESTION_RANK[question.status]) return previous;
    // Las dos revisadas: gana la revisión más nueva (un GET en vuelo no deshace una corrección).
    const newer =
      previous.status === 'REVIEWED' &&
      question.status === 'REVIEWED' &&
      (previous.reviewedAt ?? '') > (question.reviewedAt ?? '');
    return newer ? previous : question;
  });
  const header =
    QUESTIONNAIRE_RANK[old.questionnaire.status] > QUESTIONNAIRE_RANK[fetched.questionnaire.status]
      ? old.questionnaire
      : fetched.questionnaire;
  if (questions.length === 0) return { questionnaire: header, questions };
  return {
    questionnaire: {
      ...header,
      done: questions.filter((question) => hasResult(question.status)).length,
      toReview: questions.filter((question) => question.status === 'TO_REVIEW').length,
    },
    questions,
  };
}
