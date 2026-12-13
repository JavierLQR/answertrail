import { describe, expect, it } from 'vitest';

import { extractPages, UnreadablePdfError } from './pdf';
import { pdfWithPages } from './test-pdfs';

describe('extractPages', () => {
  it('una entrada por página, y la página en blanco vacía', async () => {
    await expect(
      extractPages(await pdfWithPages(['Cifrado AES-256', '', 'Copias diarias'])),
    ).resolves.toEqual(['Cifrado AES-256', '', 'Copias diarias']);
  });

  it('un archivo que no es PDF lanza UnreadablePdfError', async () => {
    await expect(
      extractPages(new TextEncoder().encode('%PDF-1.7 esto no es un PDF')),
    ).rejects.toBeInstanceOf(UnreadablePdfError);
  });
});
