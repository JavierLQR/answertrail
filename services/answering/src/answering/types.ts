// Lo que el answerer necesita de fuera: buscar en Pinecone, Gemini (evaluar, responder, reformular) y
// el bus. La lógica recibe esto; los adaptadores lo implementan, y los tests lo hacen en memoria.
import type { OutgoingEvent } from '@answertrail/contracts';

import type { ChunkMetadata } from '../indexing/types';

/** Un trozo encontrado: lo que el indexer guardó con su vector (texto, documento y página). */
export type FoundChunk = ChunkMetadata;

export interface AnswererDeps {
  /** Los k trozos más parecidos a la consulta, en el namespace de la empresa. */
  search(namespace: string, query: string, k: number): Promise<FoundChunk[]>;
  /** ¿Bastan estos trozos para responder? Cada llamada a Gemini dice los tokens que gastó. */
  evaluate(question: string, chunks: FoundChunk[]): Promise<{ enough: boolean; tokens: number }>;
  /** La respuesta y los números [n] (desde 1) de los trozos en los que se apoya. */
  answer(
    question: string,
    chunks: FoundChunk[],
  ): Promise<{ answer: string; usedChunks: number[]; tokens: number }>;
  /** Otra consulta para buscar, distinta de las ya probadas. */
  reformulate(question: string, tried: string[]): Promise<{ query: string; tokens: number }>;
  publish(event: OutgoingEvent): Promise<void>;
  now(): Date;
  sleep(ms: number): Promise<void>;
}
