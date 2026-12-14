import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { chunkPages } from './chunks';
import { fakeDeps } from './fake-deps';
import { indexDocument } from './index-document';
import { removeDocument } from './remove-document';
import { PermanentAiError, QuotaExceededError, RateLimitedError } from '../ai/errors';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const TEXT_KEY = `companies/acme/documents/${DOC}/text.json`;
const envelope = {
  eventId: 'ev-1',
  occurredAt: '2026-12-13T12:00:00.000Z',
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  version: 1 as const,
};
const extracted: ReceivedEvent<'DocumentTextExtracted'> = {
  ...envelope,
  type: 'DocumentTextExtracted',
  data: { documentId: DOC, fileName: 'politica.pdf', textKey: TEXT_KEY, pages: 25 },
};
const pagesOf = (count: number) =>
  Array.from({ length: count }, (_, i) => `Página ${i + 1}: cifrado.`);
const types = (events: { type: string }[]) => events.map((event) => event.type);

describe('chunkPages', () => {
  it('trozos de 1.000 caracteres como mucho, con su página, e ids <documentId>#0, #1…', async () => {
    const long = 'Política de copias de seguridad con retención de treinta días. '.repeat(40);
    const chunks = await chunkPages(DOC, ['', long, 'Corta']);

    expect(chunks.every((chunk) => chunk.text.length <= 1000)).toBe(true);
    expect(chunks.map((chunk) => chunk.id)).toEqual(chunks.map((_, n) => `${DOC}#${n}`));
    expect(chunks.at(-1)).toMatchObject({ text: 'Corta', page: 3 });
    expect(chunks.filter((chunk) => chunk.page === 2).length).toBeGreaterThan(1);
    expect(chunks.some((chunk) => chunk.page === 1)).toBe(false); // la página en blanco no da trozos
  });
});

describe('indexDocument', () => {
  it('indexa 25 trozos en 3 tandas: progreso 10, 20 y 25, y DocumentIndexed { chunks: 25 }', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(25) } });

    await indexDocument(extracted, fake.delivery(), fake.deps);

    expect(types(fake.published)).toEqual([
      'DocumentIndexingProgress',
      'DocumentIndexingProgress',
      'DocumentIndexingProgress',
      'DocumentIndexed',
    ]);
    expect(fake.published.slice(0, 3).map((event) => event.data)).toEqual([
      { documentId: DOC, done: 10, total: 25 },
      { documentId: DOC, done: 20, total: 25 },
      { documentId: DOC, done: 25, total: 25 },
    ]);
    expect(fake.published[3]).toEqual({
      type: 'DocumentIndexed',
      companyId: 'acme',
      actorId: 'u_ana',
      correlationId: 'c-1',
      data: { documentId: DOC, chunks: 25 },
    });
    expect(fake.namespaces.get('acme')?.get(`${DOC}#0`)?.metadata).toEqual({
      documentId: DOC,
      documentName: 'politica.pdf',
      page: 1,
      text: 'Página 1: cifrado.',
    });
  });

  it('todo va al namespace de la empresa del evento', async () => {
    const betaKey = `companies/beta/documents/${DOC}/text.json`;
    const fake = fakeDeps({ [betaKey]: { pages: pagesOf(3) } });

    await indexDocument(
      { ...extracted, companyId: 'beta', data: { ...extracted.data, textKey: betaKey } },
      fake.delivery(),
      fake.deps,
    );

    expect([...fake.namespaces.keys()]).toEqual(['beta']);
  });

  it('reintentar tras indexar reescribe los mismos ids (sin duplicar)', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(12) } });

    await indexDocument(extracted, fake.delivery(), fake.deps);
    await indexDocument(extracted, fake.delivery(2), fake.deps);

    expect(fake.namespaces.get('acme')?.size).toBe(12);
  });

  it('sin text.json: DocumentIndexFailed "no se encontró el texto del documento"', async () => {
    const fake = fakeDeps();

    await indexDocument(extracted, fake.delivery(), fake.deps);

    expect(fake.published).toEqual([
      expect.objectContaining({
        type: 'DocumentIndexFailed',
        data: { documentId: DOC, reason: 'no se encontró el texto del documento' },
      }),
    ]);
  });

  it('cuota: progreso con waitingUntil, retryIn(3600) y relanza; no publica fallo', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(15) } });
    let calls = 0;
    fake.deps.embed = async (texts) => {
      calls += 1;
      if (calls === 2) throw new QuotaExceededError();
      return texts.map(() => [1, 1]);
    };

    await expect(indexDocument(extracted, fake.delivery(), fake.deps)).rejects.toBeInstanceOf(
      QuotaExceededError,
    );
    expect(fake.retries).toEqual([3600]);
    expect(fake.published.at(-1)).toMatchObject({
      type: 'DocumentIndexingProgress',
      data: { documentId: DOC, done: 10, total: 15, waitingUntil: '2026-12-13T13:00:00.000Z' },
    });
    expect(types(fake.published)).not.toContain('DocumentIndexFailed');
  });

  it('otro error: se reencola con un error más; al tercero publica DocumentIndexFailed', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(3) } });
    fake.deps.embed = async () => {
      throw new Error('Gemini no responde');
    };

    await indexDocument(extracted, fake.delivery(1, { errorCount: 0 }), fake.deps);
    await indexDocument(extracted, fake.delivery(1, { errorCount: 1 }), fake.deps);
    expect(fake.requeued).toHaveLength(2);
    expect(types(fake.published)).toEqual([]);

    await indexDocument(extracted, fake.delivery(1, { errorCount: 2 }), fake.deps);
    expect(fake.published).toEqual([
      expect.objectContaining({
        type: 'DocumentIndexFailed',
        data: { documentId: DOC, reason: 'no se pudo indexar: Gemini no responde' },
      }),
    ]);
  });

  it('en el último intento posible (el 30) ya no se intenta: DocumentIndexFailed', async () => {
    // Si los intentos anteriores murieron por el timeout (sin llegar al catch), este es el que cierra.
    const { deps, delivery, published } = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(3) } });

    await indexDocument(extracted, delivery(30), deps);

    expect(types(published)).toEqual(['DocumentIndexFailed']);
    expect(published[0]).toMatchObject({
      data: { reason: 'se agotaron los intentos de indexarlo' },
    });
  });

  it('el límite por minuto que no se pasa esperando: vuelve en un minuto, sin contar como error', async () => {
    const { deps, delivery, published, retries, requeued } = fakeDeps({
      [TEXT_KEY]: { pages: pagesOf(3) },
    });
    deps.embed = async () => {
      throw new RateLimitedError('Gemini: demasiadas peticiones por minuto', 40_000);
    };

    await expect(indexDocument(extracted, delivery(2), deps)).rejects.toBeInstanceOf(
      RateLimitedError,
    );

    expect(retries).toEqual([60]);
    expect(requeued).toEqual([]);
    expect(types(published)).toEqual([]);
  });

  it('las esperas de cuota no gastan intentos: un error en la recepción 8 se reencola', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(3) } });
    fake.deps.embed = async () => {
      throw new Error('Gemini no responde');
    };

    await indexDocument(extracted, fake.delivery(8, { errorCount: 0 }), fake.deps);

    expect(fake.requeued).toHaveLength(1);
    expect(types(fake.published)).toEqual([]);
  });

  it('si a la Lambda le queda poco tiempo, corta y vuelve en un minuto, sin contar como error', async () => {
    // Un documento grande puede necesitar varias invocaciones: retoma donde se quedó.
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(25) } });

    await expect(
      indexDocument(extracted, fake.delivery(1, { remainingMs: 5_000 }), fake.deps),
    ).rejects.toThrow('se acabó el tiempo de la Lambda');

    expect(fake.retries).toEqual([60]);
    expect(fake.requeued).toEqual([]);
    expect(types(fake.published)).not.toContain('DocumentIndexed');
  });

  it('retoma donde se quedó: no vuelve a calcular los trozos que ya están en el índice', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(15) } });
    await fake.deps.upsert(
      'acme',
      Array.from({ length: 10 }, (_, n) => ({
        id: `${DOC}#${n}`,
        values: [1],
        metadata: { documentId: DOC, documentName: 'politica.pdf', page: n + 1, text: 'x' },
      })),
    );
    const embedded: string[][] = [];
    const embed = fake.deps.embed;
    fake.deps.embed = async (texts) => {
      embedded.push(texts);
      return embed(texts);
    };

    await indexDocument(extracted, fake.delivery(), fake.deps);

    expect(embedded.flat()).toHaveLength(5);
    expect(fake.published.at(-1)).toMatchObject({ type: 'DocumentIndexed', data: { chunks: 15 } });
  });

  it('al rendirse borra los vectores que escribió: un documento fallido no se cita', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(15) } });
    let calls = 0;
    const embed = fake.deps.embed;
    fake.deps.embed = async (texts) => {
      calls += 1;
      if (calls === 2) throw new Error('Gemini no responde');
      return embed(texts);
    };

    await indexDocument(extracted, fake.delivery(1, { errorCount: 2 }), fake.deps);

    expect(types(fake.published).at(-1)).toBe('DocumentIndexFailed');
    expect(fake.namespaces.get('acme')?.size).toBe(0);
  });

  it('un textKey que no es el de su documento: falla sin leer nada', async () => {
    const fake = fakeDeps({ 'companies/otra/documents/x/text.json': { pages: pagesOf(1) } });

    await indexDocument(
      {
        ...extracted,
        data: { ...extracted.data, textKey: 'companies/otra/documents/x/text.json' },
      },
      fake.delivery(),
      fake.deps,
    );

    expect(fake.published).toEqual([
      expect.objectContaining({
        type: 'DocumentIndexFailed',
        data: { documentId: DOC, reason: 'el evento apunta a un texto que no es el del documento' },
      }),
    ]);
    expect(fake.namespaces.size).toBe(0);
  });

  it('los motivos son cortos aunque el error traiga una novela', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(3) } });
    fake.deps.embed = async () => {
      throw new Error(`Fallo largo ${'x'.repeat(500)}\nsegunda línea`);
    };

    await indexDocument(extracted, fake.delivery(1, { errorCount: 2 }), fake.deps);

    const [failed] = fake.published;
    expect(failed).toMatchObject({ type: 'DocumentIndexFailed' });
    expect((failed!.data as { reason: string }).reason.length).toBeLessThanOrEqual(160);
  });

  it('borrado durante el indexado: borra sus vectores y no publica DocumentIndexed', async () => {
    const fake = fakeDeps({ [TEXT_KEY]: { pages: pagesOf(5) } });
    const upsert = fake.deps.upsert;
    fake.deps.upsert = async (namespace, vectors) => {
      await upsert(namespace, vectors);
      delete fake.texts[TEXT_KEY]; // DELETE /documents/{id} justo ahora
    };

    await indexDocument(extracted, fake.delivery(), fake.deps);

    expect(fake.namespaces.get('acme')?.size).toBe(0);
    expect(types(fake.published)).not.toContain('DocumentIndexed');
  });
});

describe('removeDocument', () => {
  it('borra por el prefijo <documentId># en su namespace, y nada más', async () => {
    const other = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VX';
    const fake = fakeDeps();
    await fake.deps.upsert('acme', [
      {
        id: `${DOC}#0`,
        values: [1],
        metadata: { documentId: DOC, documentName: 'a', page: 1, text: 'a' },
      },
      {
        id: `${other}#0`,
        values: [1],
        metadata: { documentId: other, documentName: 'b', page: 1, text: 'b' },
      },
    ]);

    await removeDocument(
      { ...envelope, type: 'DocumentDeleted', data: { documentId: DOC } },
      fake.deps,
    );

    expect([...(fake.namespaces.get('acme')?.keys() ?? [])]).toEqual([`${other}#0`]);
  });

  it('sin la IA configurada no hay vectores que borrar: no falla', async () => {
    const fake = fakeDeps();
    fake.deps.deleteByPrefix = async () => {
      throw new PermanentAiError('la IA no está configurada');
    };

    await expect(
      removeDocument(
        { ...envelope, type: 'DocumentDeleted', data: { documentId: DOC } },
        fake.deps,
      ),
    ).resolves.toBeUndefined();
  });
});
