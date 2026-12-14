import { describe, expect, it } from 'vitest';

import { parseDocumentKey } from './keys';

const ID = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('parseDocumentKey', () => {
  it('reconoce companies/<empresa>/documents/<id>/original.pdf', () => {
    expect(parseDocumentKey(`companies/acme/documents/${ID}/original.pdf`)).toEqual({
      companyId: 'acme',
      documentId: ID,
    });
  });

  it('no repite la regla de ids de empresa de accounts: la clave la firma la API', () => {
    expect(parseDocumentKey(`companies/Acme_1/documents/${ID}/original.pdf`)).toEqual({
      companyId: 'Acme_1',
      documentId: ID,
    });
  });

  it('rechaza otra ruta, otro archivo o un id mal formado', () => {
    for (const key of [
      `uploads/acme/documents/${ID}/original.pdf`,
      `companies/acme/documents/${ID}/text.json`,
      'companies/acme/documents/d_123/original.pdf',
      `companies/acme/documents/${ID}/original.pdf/extra`,
      'companies/%E0%A4%A/documents/x/original.pdf',
    ]) {
      expect(parseDocumentKey(key)).toBeUndefined();
    }
  });
});
