import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { deleteDocument } from './documents';
import { extractDocument } from './extract';
import { fakeDeps } from './fake-deps';
import { documentFiles } from './keys';
import { pdfWithPages } from './test-pdfs';
import type { DocumentRecord } from './types';

const ref = { companyId: 'acme', documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW' };
const { original, text } = documentFiles(ref);

/** Un documento en PENDING cuyo PDF acaba de llegar a S3. */
async function arrived(pdf: Uint8Array) {
  const fake = fakeDeps();
  const record: DocumentRecord = {
    ...ref,
    fileName: 'politica.pdf',
    size: pdf.length,
    status: 'PENDING',
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T12:00:00.000Z',
    expiresAt: 2_000_000_000,
  };
  fake.documents.set(`${ref.companyId}/${ref.documentId}`, record);
  fake.files.set(original, pdf);
  return fake;
}
const statusOf = (fake: ReturnType<typeof fakeDeps>) =>
  fake.documents.get(`${ref.companyId}/${ref.documentId}`);

describe('extractDocument', () => {
  it('un PDF con texto: text.json con sus páginas y el documento en INDEXING', async () => {
    const fake = await arrived(await pdfWithPages(['A', '', 'C']));

    await expect(extractDocument(ref, fake.deps)).resolves.toEqual({
      outcome: 'extracted',
      correlationId: 'c-1',
    });
    expect(fake.files.get(text)).toEqual({ pages: ['A', '', 'C'] });
    expect(statusOf(fake)).toMatchObject({ status: 'INDEXING', pages: 3, expiresAt: undefined });
  });

  it('un PDF sin texto: FAILED "sin texto (¿escaneado?)"', async () => {
    const fake = await arrived(await pdfWithPages(['', '  ']));

    await expect(extractDocument(ref, fake.deps)).resolves.toMatchObject({ outcome: 'failed' });
    expect(statusOf(fake)).toMatchObject({
      status: 'FAILED',
      failureReason: 'sin texto (¿escaneado?)',
    });
    expect(fake.files.has(text)).toBe(false);
  });

  it('un archivo que no es PDF: FAILED "no se pudo leer el PDF"', async () => {
    const fake = await arrived(new TextEncoder().encode('no soy un PDF'));

    await expect(extractDocument(ref, fake.deps)).resolves.toMatchObject({ outcome: 'failed' });
    expect(statusOf(fake)).toMatchObject({
      status: 'FAILED',
      failureReason: 'no se pudo leer el PDF',
    });
  });

  it('301 páginas: FAILED "demasiadas páginas (máximo 300)"', async () => {
    const fake = await arrived(await pdfWithPages(Array.from({ length: 301 }, (_, i) => `p${i}`)));

    await expect(extractDocument(ref, fake.deps)).resolves.toMatchObject({ outcome: 'failed' });
    expect(statusOf(fake)).toMatchObject({
      status: 'FAILED',
      failureReason: 'demasiadas páginas (máximo 300)',
    });
  });

  it('S3 avisa dos veces a la vez: uno extracted y otro skipped, y un solo paso a INDEXING', async () => {
    const fake = await arrived(await pdfWithPages(['A']));

    const results = await Promise.all([
      extractDocument(ref, fake.deps),
      extractDocument(ref, fake.deps),
    ]);

    expect(results.map((r) => r.outcome).sort()).toEqual(['extracted', 'skipped']);
    expect(statusOf(fake)).toMatchObject({ status: 'INDEXING', pages: 1 });
    expect(fake.files.get(text)).toEqual({ pages: ['A'] });
  });

  /** Una lectura del PDF durante la cual alguien pulsa "Borrar" (el DELETE de verdad). */
  function deletedWhileReading(fake: ReturnType<typeof fakeDeps>) {
    const ana: Principal = { userId: 'u_ana', companyId: ref.companyId, role: 'admin' };
    const read = fake.deps.readFile;
    fake.deps.readFile = async (key) => {
      const pdf = await read(key);
      await deleteDocument(ana, ref.documentId, fake.deps);
      return pdf;
    };
  }

  it('lo borran mientras se lee: skipped, sin revivirlo y sin dejar text.json', async () => {
    const fake = await arrived(await pdfWithPages(['A']));
    deletedWhileReading(fake);

    await expect(extractDocument(ref, fake.deps)).resolves.toMatchObject({ outcome: 'skipped' });
    expect(fake.documents.size).toBe(0);
    expect(fake.files.has(text)).toBe(false); // el texto de un documento borrado no se queda en S3
    expect(fake.files.has(original)).toBe(false);
  });

  it('lo borran mientras se lee un PDF sin texto: skipped, no failed', async () => {
    const fake = await arrived(await pdfWithPages(['']));
    deletedWhileReading(fake);

    await expect(extractDocument(ref, fake.deps)).resolves.toMatchObject({ outcome: 'skipped' });
  });

  it('llega el PDF de un documento ya borrado: borra el original.pdf huérfano', async () => {
    const fake = await arrived(await pdfWithPages(['A']));
    fake.documents.clear();

    await expect(extractDocument(ref, fake.deps)).resolves.toEqual({ outcome: 'skipped' });
    expect(fake.removedFiles).toEqual([[original]]);
  });

  it('un PDF repetido de un documento ya procesado: skipped y no borra nada', async () => {
    const fake = await arrived(await pdfWithPages(['A']));
    await extractDocument(ref, fake.deps);

    await expect(extractDocument(ref, fake.deps)).resolves.toEqual({ outcome: 'skipped' });
    expect(fake.removedFiles).toEqual([]);
  });

  it('un fallo de S3 al leer se relanza y el documento sigue en EXTRACTING', async () => {
    const fake = await arrived(await pdfWithPages(['A']));
    fake.deps.readFile = async () => {
      throw new Error('S3 no responde');
    };

    await expect(extractDocument(ref, fake.deps)).rejects.toThrow('S3 no responde');
    expect(statusOf(fake)).toMatchObject({ status: 'EXTRACTING' });
  });
});
