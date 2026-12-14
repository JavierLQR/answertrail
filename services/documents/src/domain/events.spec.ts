import { describe, expect, it } from 'vitest';

import { documentEvents } from './events';
import type { DocumentRecord } from './types';

const doc = (overrides: Partial<DocumentRecord> = {}): DocumentRecord => ({
  companyId: 'acme',
  documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  fileName: 'politica.pdf',
  size: 1234,
  status: 'EXTRACTING',
  uploadedBy: 'u_ana',
  correlationId: 'c-1',
  createdAt: '2026-12-13T12:00:00.000Z',
  ...overrides,
});

describe('documentEvents', () => {
  it('de PENDING a EXTRACTING (llegó el PDF): DocumentReceived', () => {
    expect(
      documentEvents({ eventName: 'MODIFY', old: doc({ status: 'PENDING' }), new: doc() }),
    ).toEqual([
      {
        type: 'DocumentReceived',
        companyId: 'acme',
        actorId: 'u_ana',
        correlationId: 'c-1',
        data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
      },
    ]);
  });

  it('de EXTRACTING a INDEXING: DocumentTextExtracted con textKey y páginas', () => {
    expect(
      documentEvents({
        eventName: 'MODIFY',
        old: doc(),
        new: doc({ status: 'INDEXING', pages: 3 }),
      }),
    ).toEqual([
      {
        type: 'DocumentTextExtracted',
        companyId: 'acme',
        actorId: 'u_ana',
        correlationId: 'c-1',
        data: {
          documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
          fileName: 'politica.pdf',
          textKey: 'companies/acme/documents/d_01KCB8Z7V3M4N5P6Q7R8S9T0VW/text.json',
          pages: 3,
        },
      },
    ]);
  });

  it('a FAILED desde EXTRACTING: DocumentFailed de la etapa extraction', () => {
    const failed = doc({ status: 'FAILED', failureReason: 'sin texto (¿escaneado?)' });
    expect(documentEvents({ eventName: 'MODIFY', old: doc(), new: failed })).toEqual([
      expect.objectContaining({
        type: 'DocumentFailed',
        data: {
          documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
          stage: 'extraction',
          reason: 'sin texto (¿escaneado?)',
          fileName: 'politica.pdf',
        },
      }),
    ]);
  });

  it('se borra uno que estaba en INDEXING: DocumentDeleted con quién lo borró (fase 4) y su nombre', () => {
    const deleted = doc({ status: 'INDEXING', deletedBy: 'u_beto' });
    expect(documentEvents({ eventName: 'REMOVE', old: deleted })).toEqual([
      {
        type: 'DocumentDeleted',
        companyId: 'acme',
        actorId: 'u_beto',
        correlationId: 'c-1',
        data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
      },
    ]);
    // Uno borrado antes de la fase 4 no dice quién.
    expect(documentEvents({ eventName: 'REMOVE', old: doc({ status: 'READY' }) })).toMatchObject([
      { actorId: null },
    ]);
  });

  it('apuntar quién lo borra (justo antes de borrarlo) no es noticia', () => {
    expect(
      documentEvents({
        eventName: 'MODIFY',
        old: doc({ status: 'READY' }),
        new: doc({ status: 'READY', deletedBy: 'u_beto' }),
      }),
    ).toEqual([]);
  });

  it('el TTL borra uno en PENDING: nada', () => {
    expect(documentEvents({ eventName: 'REMOVE', old: doc({ status: 'PENDING' }) })).toEqual([]);
  });

  it('INSERT (el ticket de subida): nada', () => {
    expect(documentEvents({ eventName: 'INSERT', new: doc({ status: 'PENDING' }) })).toEqual([]);
  });
});
