import { describe, expect, it } from 'vitest';

import { parseDocumentImage } from './documents-store';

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
