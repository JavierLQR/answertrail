import type { CreateUploadBody, UploadTicket } from '@answertrail/contracts';

import { ApiError } from '@/lib/api';
import { directUpload } from '@/lib/direct-upload';
import { errorText } from '@/lib/error-text';
import { friendlyError } from '@/lib/friendly-error';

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

const UPLOAD_FAILED = 'No se pudo preparar la subida. Inténtalo de nuevo.';

/** El texto de un fallo al subir: el de su código si la API lo explica; uno nuestro (el archivo), tal cual. */
export const uploadErrorText = (error: Error) =>
  error instanceof ApiError
    ? errorText(
        error,
        { 'document-limit': 'Tu plan no admite más documentos: borra alguno o cambia de plan.' },
        UPLOAD_FAILED,
      )
    : friendlyError(error, UPLOAD_FAILED);
