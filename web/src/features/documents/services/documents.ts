// Las llamadas de la página "Documentos": a la API (validando con los contratos) y a S3.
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

/**
 * Sube el PDF directo a S3 con el permiso (un POST de formulario) y avisa del porcentaje. Va con
 * XMLHttpRequest porque fetch no informa del progreso de la subida.
 */
export function uploadToS3(
  upload: UploadTicket['upload'],
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [field, value] of Object.entries(upload.fields)) form.append(field, value);
    form.append('file', file); // S3 exige el archivo al final del formulario
    const request = new XMLHttpRequest();
    request.open('POST', upload.url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    const failed = () => reject(new Error('No se pudo subir el archivo. Inténtalo de nuevo.'));
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.send(form);
  });
}
