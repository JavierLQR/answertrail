// Los tipos de documents y lo que la lógica necesita de fuera: la tabla y los archivos. La lógica
// recibe estas interfaces; el almacén (store/) las implementa con DynamoDB y S3, y los tests con
// memoria.
import type { DocumentStatus, DocumentText, UploadTicket } from '@answertrail/contracts';

export type DocumentRef = { companyId: string; documentId: string };

export type DocumentRecord = DocumentRef & {
  fileName: string;
  size: number;
  status: DocumentStatus;
  pages?: number;
  /** Cuántos trozos quedaron en Pinecone (al pasar a READY). */
  chunks?: number;
  failureReason?: string;
  uploadedBy: string;
  correlationId: string;
  createdAt: string;
  /** Solo mientras está en PENDING: si el PDF nunca llega, el TTL lo borra (segundos epoch). */
  expiresAt?: number;
  /** Quién lo borra: se apunta justo antes de borrarlo, y el relay lo lee (fase 4). */
  deletedBy?: string;
};

export interface DocumentsStore {
  createDocument(record: DocumentRecord): Promise<void>;
  getDocument(ref: DocumentRef): Promise<DocumentRecord | undefined>;
  /** De 25 en 25, del más nuevo al más viejo. `cursor` es el id del último de la página anterior. */
  listDocuments(
    companyId: string,
    cursor?: string,
  ): Promise<{ items: DocumentRecord[]; nextCursor: string | null }>;
  /** Lo borra, apuntando antes quién. false si no existía. */
  removeDocument(ref: DocumentRef, deletedBy: string): Promise<boolean>;
  /** Cuántos documentos tiene la empresa, en cualquier estado. */
  countDocuments(companyId: string): Promise<number>;
  /** El límite de documentos de su plan (null: sin límite); sin PlanChanged aún, el de free. */
  getDocumentLimit(companyId: string): Promise<number | null>;
  /**
   * Guarda el límite que trae un PlanChanged, salvo que ya haya uno más nuevo (`planAt`, su
   * occurredAt): un reintento de SQS puede llegar después del cambio siguiente. false si no.
   */
  saveDocumentLimit(companyId: string, limit: number | null, planAt: string): Promise<boolean>;
  /** PENDING o EXTRACTING → EXTRACTING, sin caducidad. undefined si no estaba en esos estados. */
  claimDocument(ref: DocumentRef): Promise<DocumentRecord | undefined>;
  /** EXTRACTING → INDEXING. false si ya no estaba en EXTRACTING. */
  finishExtraction(ref: DocumentRef, pages: number): Promise<boolean>;
  /** EXTRACTING → FAILED con su motivo. false si ya no estaba en EXTRACTING. */
  failExtraction(ref: DocumentRef, reason: string): Promise<boolean>;
  /** INDEXING → READY con sus trozos. false si ya no estaba en INDEXING. */
  markIndexed(ref: DocumentRef, chunks: number): Promise<boolean>;
  /** INDEXING → FAILED con su motivo. false si ya no estaba en INDEXING. */
  failIndexing(ref: DocumentRef, reason: string): Promise<boolean>;
}

/** Un cambio del documento en la tabla, como lo ve el relay (antes y después). */
export type DocumentChange = {
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
  old?: DocumentRecord;
  new?: DocumentRecord;
};

/** Lo que necesita documents/indexed: cerrar el documento cuando answering termina. */
export type IndexedDeps = Pick<DocumentsStore, 'markIndexed' | 'failIndexing'>;

/** Lo que necesita la API: la tabla, los archivos, y de dónde salen los ids y la hora. */
export type DocumentsDeps = Pick<
  DocumentsStore,
  | 'createDocument'
  | 'getDocument'
  | 'listDocuments'
  | 'removeDocument'
  | 'countDocuments'
  | 'getDocumentLimit'
> &
  Pick<DocumentFiles, 'presignUpload' | 'removeFiles'> & {
    newDocumentId(): string;
    newCorrelationId(): string;
    now(): Date;
  };

/** Lo que necesita el extractor: reclamar, leer, guardar el texto y cerrar el documento. */
export type ExtractorDeps = Pick<
  DocumentsStore,
  'claimDocument' | 'getDocument' | 'finishExtraction' | 'failExtraction'
> &
  Pick<DocumentFiles, 'readFile' | 'writeText' | 'removeFiles'>;

export interface DocumentFiles {
  /** El permiso para subir el PDF directo a S3 (POST de formulario), con su tamaño exacto. */
  presignUpload(key: string, size: number): Promise<UploadTicket['upload']>;
  readFile(key: string): Promise<Uint8Array>;
  writeText(key: string, text: DocumentText): Promise<void>;
  removeFiles(keys: string[]): Promise<void>;
}
