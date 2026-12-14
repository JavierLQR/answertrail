import type { CreateUploadBody, UploadTicket } from '@answertrail/contracts';

import { checkFile } from './check-file';

type UploadDeps = {
  createUpload(body: CreateUploadBody): Promise<UploadTicket>;
  uploadToS3(
    upload: UploadTicket['upload'],
    file: File,
    onProgress: (percent: number) => void,
  ): Promise<void>;
  deleteDocument(id: string): Promise<void>;
};

/**
 * Sube un PDF: lo comprueba, pide el permiso a la API y lo sube a S3. Si la subida a S3 falla, borra
 * el documento recién creado: así no queda una fila "en cola" que nunca recibirá su archivo.
 */
export async function uploadDocument(
  file: File,
  deps: UploadDeps,
  onProgress: (percent: number) => void,
): Promise<void> {
  const problem = checkFile(file);
  if (problem) throw new Error(problem);
  const ticket = await deps.createUpload({ fileName: file.name, size: file.size });
  onProgress(0);
  try {
    await deps.uploadToS3(ticket.upload, file, onProgress);
  } catch (error) {
    await deps.deleteDocument(ticket.document.id).catch(() => undefined); // si tampoco se puede, el TTL lo borra
    throw error;
  }
}
