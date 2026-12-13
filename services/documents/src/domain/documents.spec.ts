import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { deleteDocument, getDocument, listDocuments, startUpload } from './documents';
import { fakeDeps } from './fake-deps';

const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'admin' };
const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'admin' };
const body = { fileName: 'politica.pdf', size: 1234 };

describe('la lógica de documents', () => {
  it('startUpload: guarda PENDING con caducidad de un día y firma su original.pdf', async () => {
    const { deps, documents, presigned } = fakeDeps();

    const ticket = await startUpload(ana, body, deps);

    const id = ticket.document.id;
    expect(ticket.document).toEqual({
      id,
      fileName: 'politica.pdf',
      size: 1234,
      status: 'PENDING',
      pages: null,
      failureReason: null,
      createdAt: '2026-12-13T12:00:00.000Z',
    });
    expect(documents.get(`acme/${id}`)).toMatchObject({
      uploadedBy: 'u_ana',
      correlationId: expect.any(String),
      expiresAt: Date.parse('2026-12-14T12:00:00Z') / 1000,
    });
    expect(presigned).toEqual([{ key: `companies/acme/documents/${id}/original.pdf`, size: 1234 }]);
    expect(ticket.upload.url).toBe('https://s3.test/answertrail-documents-test');
  });

  it('getDocument con el id de otra empresa: 404 document-not-found', async () => {
    const { deps } = fakeDeps();
    const { document } = await startUpload(ana, body, deps);

    await expect(getDocument(ana, document.id, deps)).resolves.toMatchObject({ id: document.id });
    await expect(getDocument(beto, document.id, deps)).rejects.toMatchObject({
      status: 404,
      code: 'document-not-found',
    });
  });

  it('deleteDocument borra el ítem y sus dos archivos; la segunda vez, 404 y nada más', async () => {
    const { deps, documents, removedFiles } = fakeDeps();
    const { document } = await startUpload(ana, body, deps);

    await deleteDocument(ana, document.id, deps);
    expect(documents.size).toBe(0);
    expect(removedFiles).toEqual([
      [
        `companies/acme/documents/${document.id}/original.pdf`,
        `companies/acme/documents/${document.id}/text.json`,
      ],
    ]);

    await expect(deleteDocument(ana, document.id, deps)).rejects.toMatchObject({ status: 404 });
    expect(removedFiles).toHaveLength(1);
  });

  it('deleteDocument con el id de otra empresa: 404 y el documento sigue ahí', async () => {
    const { deps, documents } = fakeDeps();
    const { document } = await startUpload(ana, body, deps);

    await expect(deleteDocument(beto, document.id, deps)).rejects.toMatchObject({ status: 404 });
    expect(documents.size).toBe(1);
  });

  it('listDocuments devuelve vistas y su nextCursor', async () => {
    const { deps } = fakeDeps();
    for (let i = 0; i < 26; i += 1) await startUpload(ana, body, deps);

    const page = await listDocuments(ana, undefined, deps);
    expect(page.items).toHaveLength(25);
    expect(page.items[0]).toMatchObject({ status: 'PENDING', pages: null });
    expect(page.nextCursor).toBe(page.items[24]!.id);
    const rest = await listDocuments(ana, page.nextCursor!, deps);
    expect(rest).toMatchObject({ items: [expect.any(Object)], nextCursor: null });
  });
});
