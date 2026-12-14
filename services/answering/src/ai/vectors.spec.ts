import { describe, expect, it } from 'vitest';

import { toFoundChunks } from './vectors';

describe('toFoundChunks', () => {
  it('solo los trozos con la metadata completa: lo que llega de Pinecone se valida', () => {
    const chunk = {
      documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VA',
      documentName: 'politica.pdf',
      page: 3,
      text: 'AES-256.',
    };

    expect(
      toFoundChunks([{ metadata: chunk }, { metadata: { documentId: 'd_x', page: '3' } }, {}]),
    ).toEqual([chunk]);
  });
});
