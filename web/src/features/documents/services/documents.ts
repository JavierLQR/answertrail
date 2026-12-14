// Las llamadas de la página "Documentos" a la API, validando con los contratos.
import { CreateUploadBody, DocumentList, UploadTicket } from '@answertrail/contracts';

import { api } from '@/lib/api';

export function listDocuments(cursor?: string): Promise<DocumentList> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return api(`/documents${query}`, { schema: DocumentList });
}

export function createUpload(body: CreateUploadBody): Promise<UploadTicket> {
  return api('/documents/uploads', {
    method: 'POST',
    body: CreateUploadBody.parse(body),
    schema: UploadTicket,
  });
}

export function deleteDocument(id: string): Promise<void> {
  return api(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
