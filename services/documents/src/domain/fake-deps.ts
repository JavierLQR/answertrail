// Dependencias de mentira para los tests de la lógica: la tabla y S3 en memoria, con las mismas
// reglas que el almacén de verdad (el orden de la lista, el cursor y las condiciones).
import { type DocumentText, PLANS } from '@answertrail/contracts';

import type {
  DocumentRecord,
  DocumentRef,
  DocumentsDeps,
  DocumentsStore,
  ExtractorDeps,
  IndexedDeps,
} from './types';

const key = ({ companyId, documentId }: DocumentRef) => `${companyId}/${documentId}`;

export function fakeDeps() {
  const documents = new Map<string, DocumentRecord>();
  const files = new Map<string, Uint8Array | DocumentText>();
  const presigned: { key: string; size: number }[] = [];
  const removedFiles: string[][] = [];
  /** Quién borró cada documento (fase 4), por `<companyId>/<documentId>`. */
  const deletedBy = new Map<string, string>();
  const limits = new Map<string, { limit: number | null; planAt: string }>();
  let counter = 0;

  /** Cambia el estado solo si el documento está en uno de `from`, como la condición del almacén. */
  const move = (ref: DocumentRef, from: string[], changes: Partial<DocumentRecord>) => {
    const record = documents.get(key(ref));
    if (!record || !from.includes(record.status)) return undefined;
    const next = { ...record, ...changes };
    documents.set(key(ref), next);
    return { ...next };
  };

  const deps: DocumentsDeps &
    ExtractorDeps &
    IndexedDeps &
    Pick<DocumentsStore, 'saveDocumentLimit'> = {
    async createDocument(record) {
      documents.set(key(record), { ...record });
    },
    async getDocument(ref) {
      const record = documents.get(key(ref));
      return record && { ...record };
    },
    async listDocuments(companyId, cursor) {
      const all = [...documents.values()]
        .filter((d) => d.companyId === companyId && (!cursor || d.documentId < cursor))
        .sort((a, b) => b.documentId.localeCompare(a.documentId));
      const items = all.slice(0, 25);
      return { items, nextCursor: all.length > 25 ? items[24]!.documentId : null };
    },
    async removeDocument(ref, by) {
      const removed = documents.delete(key(ref));
      if (removed) deletedBy.set(key(ref), by);
      return removed;
    },
    async countDocuments(companyId) {
      return [...documents.values()].filter((d) => d.companyId === companyId).length;
    },
    async getDocumentLimit(companyId) {
      const saved = limits.get(companyId);
      return saved ? saved.limit : PLANS.free.documents;
    },
    async saveDocumentLimit(companyId, limit, planAt) {
      const saved = limits.get(companyId);
      if (saved && saved.planAt > planAt) return false;
      limits.set(companyId, { limit, planAt });
      return true;
    },
    async presignUpload(fileKey, size) {
      presigned.push({ key: fileKey, size });
      return {
        url: 'https://s3.test/answertrail-documents-test',
        fields: { key: fileKey },
        expiresAt: '2026-12-13T12:15:00.000Z',
      };
    },
    async removeFiles(keys) {
      removedFiles.push(keys);
      for (const fileKey of keys) files.delete(fileKey);
    },
    async claimDocument(ref) {
      return move(ref, ['PENDING', 'EXTRACTING'], { status: 'EXTRACTING', expiresAt: undefined });
    },
    async finishExtraction(ref, pages) {
      return move(ref, ['EXTRACTING'], { status: 'INDEXING', pages }) !== undefined;
    },
    async failExtraction(ref, reason) {
      return move(ref, ['EXTRACTING'], { status: 'FAILED', failureReason: reason }) !== undefined;
    },
    async markIndexed(ref, chunks) {
      return move(ref, ['INDEXING'], { status: 'READY', chunks }) !== undefined;
    },
    async failIndexing(ref, reason) {
      return move(ref, ['INDEXING'], { status: 'FAILED', failureReason: reason }) !== undefined;
    },
    async readFile(fileKey) {
      const file = files.get(fileKey);
      if (!(file instanceof Uint8Array)) throw new Error(`NoSuchKey: ${fileKey}`);
      return new Uint8Array(file); // una copia, como cada lectura de S3
    },
    async writeText(fileKey, text) {
      files.set(fileKey, text);
    },
    // Ids que cumplen el contrato (d_ + 26 de Crockford) y crecen: el último es el más nuevo.
    newDocumentId: () => `d_${String((counter += 1)).padStart(26, '0')}`,
    newCorrelationId: () => `c-${counter}`,
    now: () => new Date('2026-12-13T12:00:00Z'),
  };

  return { deps, documents, files, presigned, removedFiles, deletedBy };
}
