import type { CreateUploadBody, UploadTicket } from '@answertrail/contracts';

import { directUpload } from '@/lib/direct-upload';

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

/** Sube un PDF (ver directUpload): si la subida a S3 falla, borra el documento recién creado. */
export async function uploadDocument(
  file: File,
  deps: UploadDeps,
  onProgress: (percent: number) => void,
): Promise<void> {
  await directUpload(
    file,
    {
      check: checkFile,
      create: async (body) => {
        const ticket = await deps.createUpload(body);
        return { id: ticket.document.id, upload: ticket.upload };
      },
      uploadToS3: deps.uploadToS3,
      remove: async (id) => {
        await deps.deleteDocument(id); // borra el documento esté como esté
        return true;
      },
    },
    onProgress,
  );
}
