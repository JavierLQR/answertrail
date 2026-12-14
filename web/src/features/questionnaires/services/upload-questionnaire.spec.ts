import type { QuestionnaireUploadTicket } from '@answertrail/contracts';
import { describe, expect, it, vi } from 'vitest';

import { uploadQuestionnaire } from './upload-questionnaire';

const ticket: QuestionnaireUploadTicket = {
  questionnaire: {
    id: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
    fileName: 'a.xlsx',
    size: 3,
    format: 'xlsx',
    status: 'PENDING',
    total: 0,
    done: 0,
    toReview: 0,
    failureReason: null,
    createdAt: '2026-12-13T12:00:00.000Z',
    approvedBy: null,
    approvedAt: null,
  },
  upload: { url: 'https://s3.test/b', fields: {}, expiresAt: '2026-12-13T12:15:00.000Z' },
};
const file = { name: 'a.xlsx', size: 3 } as File;

describe('uploadQuestionnaire', () => {
  it('sube con el permiso y devuelve el id, para abrir el cuestionario', async () => {
    const deps = {
      createUpload: vi.fn(async () => ticket),
      uploadToS3: vi.fn(async () => undefined),
      cancelUpload: vi.fn(),
    };

    await expect(uploadQuestionnaire(file, deps, () => {})).resolves.toBe(ticket.questionnaire.id);
    expect(deps.createUpload).toHaveBeenCalledWith({ fileName: 'a.xlsx', size: 3 });
    expect(deps.uploadToS3).toHaveBeenCalledWith(ticket.upload, file, expect.any(Function));
  });

  it('si la subida a S3 falla, cancela el cuestionario recién creado y avisa del fallo', async () => {
    const deps = {
      createUpload: vi.fn(async () => ticket),
      uploadToS3: vi.fn(async () => {
        throw new Error('No se pudo subir el archivo. Inténtalo de nuevo.');
      }),
      cancelUpload: vi.fn(async () => true),
    };

    await expect(uploadQuestionnaire(file, deps, () => {})).rejects.toThrow('No se pudo subir');
    expect(deps.cancelUpload).toHaveBeenCalledWith(ticket.questionnaire.id);
  });

  it('el navegador vio un error, pero el archivo había llegado (ya se está leyendo): fue bien', async () => {
    const deps = {
      createUpload: vi.fn(async () => ticket),
      uploadToS3: vi.fn(async () => {
        throw new Error('No se pudo subir el archivo. Inténtalo de nuevo.');
      }),
      cancelUpload: vi.fn(async () => false), // la API respondió 409: ya no espera su archivo
    };

    await expect(uploadQuestionnaire(file, deps, () => {})).resolves.toBe(ticket.questionnaire.id);
  });

  it('un archivo que no vale no pide ningún ticket', async () => {
    const deps = { createUpload: vi.fn(), uploadToS3: vi.fn(), cancelUpload: vi.fn() };

    await expect(
      uploadQuestionnaire({ name: 'politica.pdf', size: 3 } as File, deps, () => {}),
    ).rejects.toThrow('Solo se aceptan Excel (.xlsx) o CSV');
    expect(deps.createUpload).not.toHaveBeenCalled();
  });
});
