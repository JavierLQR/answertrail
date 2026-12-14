// Lo que el indexado necesita de fuera: el texto del documento (S3), los embeddings (Gemini), el
// índice de vectores (Pinecone) y el bus. La lógica recibe esto; los adaptadores lo implementan, y
// los tests lo hacen en memoria.
import type { DocumentText, OutgoingEvent } from '@answertrail/contracts';

export type Chunk = { id: string; text: string; page: number };

/** Lo que guarda cada vector en Pinecone, para citar documento y página al responder. */
type ChunkMetadata = {
  documentId: string;
  documentName: string;
  page: number;
  text: string;
};

export type Vector = { id: string; values: number[]; metadata: ChunkMetadata };

/** Gemini respondió 429 por la cuota diaria gratis: no es un fallo, hay que esperar. */
export class QuotaExceededError extends Error {
  constructor(cause?: unknown) {
    super('Se acabó la cuota diaria de Gemini', { cause });
    this.name = 'QuotaExceededError';
  }
}

/** Un fallo que no se arregla reintentando (falta configuración, por ejemplo). */
export class PermanentIndexingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentIndexingError';
  }
}

export interface IndexingDeps {
  /** El text.json del documento, o undefined si ya no existe (el documento se borró). */
  readText(key: string): Promise<DocumentText | undefined>;
  textExists(key: string): Promise<boolean>;
  embed(texts: string[]): Promise<number[][]>;
  upsert(namespace: string, vectors: Vector[]): Promise<void>;
  /** De estos ids, los que ya están en el índice (para retomar un documento a medias). */
  existingIds(namespace: string, ids: string[]): Promise<Set<string>>;
  deleteVectors(namespace: string, ids: string[]): Promise<void>;
  deleteByPrefix(namespace: string, prefix: string): Promise<void>;
  publish(event: OutgoingEvent): Promise<void>;
  now(): Date;
}
