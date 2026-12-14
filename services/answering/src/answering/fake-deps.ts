// Dependencias de mentira para los tests del answerer: Pinecone y Gemini con respuestas fijas.
import type { OutgoingEvent } from '@answertrail/contracts';

import { fakeDelivery } from '../fake-delivery';
import type { AnswererDeps, FoundChunk } from './types';

export function fakeAnswerer(
  options: {
    /** Los trozos de cada namespace (empresa); la búsqueda devuelve siempre los mismos. */
    chunks?: Record<string, FoundChunk[]>;
    /** Lo que dice `evaluate` en cada llamada; cuando se acaban, "no basta". */
    enough?: boolean[];
    /** Los números [n] (desde 1) que devuelve `answer` como trozos usados. */
    usedChunks?: number[];
  } = {},
) {
  const verdicts = [...(options.enough ?? [])];
  const calls = {
    search: [] as { namespace: string; query: string; k: number }[],
    evaluate: 0,
    reformulate: [] as string[][],
  };
  const published: OutgoingEvent[] = [];
  const slept: number[] = [];

  const deps: AnswererDeps = {
    async search(namespace, query, k) {
      calls.search.push({ namespace, query, k });
      return options.chunks?.[namespace] ?? [];
    },
    async evaluate() {
      calls.evaluate += 1;
      return { enough: verdicts.shift() ?? false, tokens: 100 };
    },
    async answer() {
      return {
        answer: 'Sí, con AES-256.',
        usedChunks: options.usedChunks ?? [2, 1, 2],
        tokens: 300,
      };
    },
    async reformulate(question, tried) {
      calls.reformulate.push([...tried]);
      return { query: `${question} (otra forma ${tried.length})`, tokens: 50 };
    },
    async publish(event) {
      published.push(event);
    },
    now: () => new Date('2026-12-13T12:00:00Z'),
    sleep: async (ms) => {
      slept.push(ms);
    },
  };

  return { deps, calls, published, slept, ...fakeDelivery() };
}
