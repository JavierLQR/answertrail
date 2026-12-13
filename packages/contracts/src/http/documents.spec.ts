import { describe, expect, it } from 'vitest';

import { CreateUploadBody, DocumentId, MAX_DOCUMENT_BYTES } from './documents';

const ULID = '01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los contratos de documentos', () => {
  it('CreateUploadBody acepta "Política.PDF" y recorta espacios', () => {
    expect(CreateUploadBody.parse({ fileName: '  Política.PDF ', size: 1234 })).toEqual({
      fileName: 'Política.PDF',
      size: 1234,
    });
  });

  it('CreateUploadBody rechaza otra extensión, tamaño 0 y más de 20 MB', () => {
    expect(CreateUploadBody.safeParse({ fileName: 'foto.png', size: 10 }).success).toBe(false);
    expect(CreateUploadBody.safeParse({ fileName: 'a.pdf', size: 0 }).success).toBe(false);
    expect(
      CreateUploadBody.safeParse({ fileName: 'a.pdf', size: MAX_DOCUMENT_BYTES + 1 }).success,
    ).toBe(false);
    expect(
      CreateUploadBody.safeParse({ fileName: `${'a'.repeat(197)}.pdf`, size: 10 }).success,
    ).toBe(false);
  });

  it('DocumentId exige d_ más un ULID', () => {
    expect(DocumentId.safeParse(`d_${ULID}`).success).toBe(true);
    for (const bad of ['d_123', `D_${ULID}`, `d_${ULID.toLowerCase()}`, ULID]) {
      expect(DocumentId.safeParse(bad).success).toBe(false);
    }
  });
});
