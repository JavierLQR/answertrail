import type { UploadTicket } from '@answertrail/contracts';
import { describe, expect, it, vi } from 'vitest';

import { uploadDocument } from './upload-document';

const ticket: UploadTicket = {
  document: {
    id: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
    fileName: 'a.pdf',
    size: 3,
    status: 'PENDING',
    pages: null,
    failureReason: null,
    createdAt: '2026-12-13T12:00:00.000Z',
  },
  upload: { url: 'https://s3.test/b', fields: {}, expiresAt: '2026-12-13T12:15:00.000Z' },
};
const file = { name: 'a.pdf', size: 3 } as File;

describe('uploadDocument', () => {
  it('si la subida a S3 falla, borra el documento recién creado y avisa del fallo', async () => {
    const deps = {
      createUpload: vi.fn(async () => ticket),
      uploadToS3: vi.fn(async () => {
        throw new Error('No se pudo subir el archivo. Inténtalo de nuevo.');
      }),
      deleteDocument: vi.fn(async () => undefined),
    };

    await expect(uploadDocument(file, deps, () => {})).rejects.toThrow('No se pudo subir');
    expect(deps.deleteDocument).toHaveBeenCalledWith(ticket.document.id);
  });

  it('un archivo que no vale no pide ningún ticket', async () => {
    const deps = { createUpload: vi.fn(), uploadToS3: vi.fn(), deleteDocument: vi.fn() };

    await expect(
      uploadDocument({ name: 'foto.png', size: 3 } as File, deps, () => {}),
    ).rejects.toThrow('Solo se aceptan PDF');
    expect(deps.createUpload).not.toHaveBeenCalled();
  });
});
