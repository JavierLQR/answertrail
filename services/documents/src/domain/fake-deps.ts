// Dependencias de mentira para los tests de la lógica: la tabla y S3 en memoria, con las mismas
// reglas que el almacén de verdad (el orden de la lista, el cursor y las condiciones).
import type { DocumentRecord, DocumentRef, DocumentsDeps } from './types';

const key = ({ companyId, documentId }: DocumentRef) => `${companyId}/${documentId}`;

export function fakeDeps() {
  const documents = new Map<string, DocumentRecord>();
  const presigned: { key: string; size: number }[] = [];
  const removedFiles: string[][] = [];
  let counter = 0;

  const deps: DocumentsDeps = {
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
    async removeDocument(ref) {
      return documents.delete(key(ref));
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
    },
    // Ids que cumplen el contrato (d_ + 26 de Crockford) y crecen: el último es el más nuevo.
    newDocumentId: () => `d_${String((counter += 1)).padStart(26, '0')}`,
    newCorrelationId: () => `c-${counter}`,
    now: () => new Date('2026-12-13T12:00:00Z'),
  };

  return { deps, documents, presigned, removedFiles };
}
