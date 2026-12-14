// El grafo del answerer: busca en los documentos de la empresa, decide si basta, y responde, reformula
// la búsqueda (como mucho dos veces) o lo deja por revisar. Las citas salen de los trozos usados: el
// modelo solo dice sus números, nunca las escribe.
import type { Citation } from '@answertrail/contracts';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';

import type { AnswererDeps, FoundChunk } from './types';

/** 3 búsquedas como mucho: la primera y 2 reformulaciones. */
const MAX_SEARCHES = 3;
/** Los trozos que se traen en cada búsqueda. */
const K = 5;

const REASONS = {
  noDocuments: 'todavía no hay documentos listos para responder',
  notEnough: 'no encontré evidencia suficiente en tus documentos',
  noCitations: 'la respuesta no cita ningún documento',
};

type GraphResult = {
  status: 'ANSWERED' | 'TO_REVIEW';
  answer: string;
  citations: Citation[];
  reason?: string;
};

const State = Annotation.Root({
  question: Annotation<string>,
  query: Annotation<string>,
  /** Las consultas ya buscadas, en orden. */
  tried: Annotation<string[]>({ reducer: (all, more) => all.concat(more), default: () => [] }),
  chunks: Annotation<FoundChunk[]>,
  enough: Annotation<boolean>,
  tokens: Annotation<number>({ reducer: (sum, more) => sum + more, default: () => 0 }),
  result: Annotation<GraphResult>,
});
type GraphState = typeof State.State;

type GraphDeps = Pick<AnswererDeps, 'search' | 'evaluate' | 'answer' | 'reformulate'>;

export function answerGraph(deps: GraphDeps, namespace: string) {
  return (
    new StateGraph(State)
      .addNode('search', async ({ query }: GraphState) => ({
        chunks: await deps.search(namespace, query, K),
        tried: [query],
      }))
      .addNode('evaluate', ({ question, chunks }: GraphState) => deps.evaluate(question, chunks))
      .addNode('reformulate', ({ question, tried }: GraphState) =>
        deps.reformulate(question, tried),
      )
      .addNode('answer', async ({ question, chunks }: GraphState) => {
        const { answer, usedChunks, tokens } = await deps.answer(question, chunks);
        const citations = citationsOf(chunks, usedChunks);
        const result: GraphResult =
          citations.length > 0
            ? { status: 'ANSWERED', answer, citations }
            : { status: 'TO_REVIEW', answer, citations, reason: REASONS.noCitations };
        return { result, tokens };
      })
      .addNode('review', ({ chunks }: GraphState) => ({
        result: {
          status: 'TO_REVIEW' as const,
          answer: '',
          citations: [],
          reason: chunks.length === 0 ? REASONS.noDocuments : REASONS.notEnough,
        },
      }))
      .addEdge(START, 'search')
      // Sin ningún trozo, la empresa no tiene documentos indexados: preguntar a Gemini no sirve.
      .addConditionalEdges(
        'search',
        ({ chunks }) => (chunks.length === 0 ? 'review' : 'evaluate'),
        ['review', 'evaluate'],
      )
      .addConditionalEdges(
        'evaluate',
        ({ enough, tried }) =>
          enough ? 'answer' : tried.length < MAX_SEARCHES ? 'reformulate' : 'review',
        ['answer', 'reformulate', 'review'],
      )
      .addEdge('reformulate', 'search')
      .addEdge('answer', END)
      .addEdge('review', END)
      .compile()
  );
}

/** Las citas de los trozos usados ([n], desde 1), sin repetir documento y página. */
function citationsOf(chunks: FoundChunk[], used: number[]): Citation[] {
  const citations = new Map<string, Citation>();
  for (const n of used) {
    const chunk = chunks[n - 1];
    if (!chunk) continue; // un número que no existe (el modelo se lo inventó) no cita nada
    const { documentId, documentName, page } = chunk;
    citations.set(`${documentId}#${page}`, { documentId, documentName, page });
  }
  return [...citations.values()];
}
