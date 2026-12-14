import { describe, expect, it } from 'vitest';

import { parseDocumentImage, toDocumentChange } from './documents-store';

// Un ítem tal como sale del stream de la tabla (ya sin el formato de DynamoDB).
const image = {
  PK: 'COMPANY#acme',
  SK: 'DOC#d_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  type: 'document',
  fileName: 'politica.pdf',
  size: 1234,
  status: 'INDEXING',
  pages: 3,
  uploadedBy: 'u_ana',
  correlationId: 'c-1',
  createdAt: '2026-12-13T12:00:00.000Z',
};

describe('parseDocumentImage', () => {
  it('saca companyId y documentId de PK y SK', () => {
    expect(parseDocumentImage(image)).toEqual({
      companyId: 'acme',
      documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      fileName: 'politica.pdf',
      size: 1234,
      status: 'INDEXING',
      pages: 3,
      uploadedBy: 'u_ana',
      correlationId: 'c-1',
      createdAt: '2026-12-13T12:00:00.000Z',
    });
  });

  it('rechaza un ítem sin los campos del documento', () => {
    const broken = Object.fromEntries(
      Object.entries(image).filter(([name]) => name !== 'fileName'),
    );
    expect(() => parseDocumentImage(broken)).toThrow(/fileName/);
  });
});

describe('toDocumentChange (lo que lee el relay)', () => {
  it('un documento: sus dos imágenes, leídas con el esquema', () => {
    expect(
      toDocumentChange({
        eventName: 'MODIFY',
        oldImage: image,
        newImage: { ...image, status: 'READY', chunks: 7 },
      }),
    ).toMatchObject({
      eventName: 'MODIFY',
      old: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', status: 'INDEXING' },
      new: { status: 'READY', chunks: 7 },
    });
  });

  it('otra ficha de la tabla (el límite del plan) no es un documento: se ignora sin fallar', () => {
    expect(
      toDocumentChange({
        eventName: 'INSERT',
        newImage: {
          PK: 'COMPANY#acme',
          SK: 'LIMITS',
          type: 'limits',
          planAt: '2026-12-13T10:00:00.000Z',
        },
      }),
    ).toBeUndefined();
  });
});
