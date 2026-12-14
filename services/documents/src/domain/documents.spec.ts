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

  it('fase 4: deleteDocument apunta quién lo borró (para el historial)', async () => {
    const { deps, deletedBy } = fakeDeps();
    const { document } = await startUpload(ana, body, deps);
    await deleteDocument(ana, document.id, deps);
    expect(deletedBy.get(`acme/${document.id}`)).toBe('u_ana');
  });

  it('deleteDocument con el id de otra empresa: 404 y el documento sigue ahí', async () => {
    const { deps, documents } = fakeDeps();
    const { document } = await startUpload(ana, body, deps);

    await expect(deleteDocument(beto, document.id, deps)).rejects.toMatchObject({ status: 404 });
    expect(documents.size).toBe(1);
  });

  it('listDocuments devuelve vistas y su nextCursor', async () => {
    const { deps } = fakeDeps();
    // 26 documentos: un plan sin límite (en free serían 5).
    await deps.saveDocumentLimit('acme', null, '2026-12-13T10:00:00.000Z');
    for (let i = 0; i < 26; i += 1) await startUpload(ana, body, deps);

    const page = await listDocuments(ana, undefined, deps);
    expect(page.items).toHaveLength(25);
    expect(page.items[0]).toMatchObject({ status: 'PENDING', pages: null });
    expect(page.nextCursor).toBe(page.items[24]!.id);
    const rest = await listDocuments(ana, page.nextCursor!, deps);
    expect(rest).toMatchObject({ items: [expect.any(Object)], nextCursor: null });
  });
});

describe('el límite de documentos del plan', () => {
  it('free (sin límite guardado): 5 documentos; el sexto, 409 document-limit y no se crea', async () => {
    const { deps, documents, presigned } = fakeDeps();
    for (let i = 0; i < 5; i++) await startUpload(ana, body, deps);
    await expect(startUpload(ana, body, deps)).rejects.toMatchObject({
      status: 409,
      code: 'document-limit',
    });
    expect(documents.size).toBe(5);
    expect(presigned).toHaveLength(5);
    // Cada empresa cuenta lo suyo.
    await expect(startUpload(beto, body, deps)).resolves.toHaveProperty('document');
  });

  it('un plan sin límite de documentos (null) deja subir los que hagan falta', async () => {
    const { deps, documents } = fakeDeps();
    await deps.saveDocumentLimit('acme', null, '2026-12-13T10:00:00.000Z');
    for (let i = 0; i < 7; i++) await startUpload(ana, body, deps);
    expect(documents.size).toBe(7);
  });

  it('bajar de plan con más documentos de los que permite: no se borra nada y no deja subir más', async () => {
    const { deps, documents } = fakeDeps();
    await deps.saveDocumentLimit('acme', 50, '2026-12-13T10:00:00.000Z');
    for (let i = 0; i < 7; i++) await startUpload(ana, body, deps);
    await deps.saveDocumentLimit('acme', 5, '2026-12-13T11:00:00.000Z');
    expect(documents.size).toBe(7);
    await expect(startUpload(ana, body, deps)).rejects.toMatchObject({
      status: 409,
      code: 'document-limit',
    });
    // Borrando hasta quedar por debajo, se puede volver a subir.
    const { items } = await listDocuments(ana, undefined, deps);
    for (const { id } of items.slice(0, 3)) await deleteDocument(ana, id, deps);
    await expect(startUpload(ana, body, deps)).resolves.toHaveProperty('document');
  });
});
