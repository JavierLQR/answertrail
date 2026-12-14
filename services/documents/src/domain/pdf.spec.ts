import { describe, expect, it } from 'vitest';

import { extractPages, TooManyPagesError, UnreadablePdfError } from './pdf';
import { pdfWithPages } from './test-pdfs';

describe('extractPages', () => {
  it('una entrada por página, y la página en blanco vacía', async () => {
    await expect(
      extractPages(await pdfWithPages(['Cifrado AES-256', '', 'Copias diarias']), 300),
    ).resolves.toEqual(['Cifrado AES-256', '', 'Copias diarias']);
  });

  it('un archivo que no es PDF lanza UnreadablePdfError', async () => {
    await expect(
      extractPages(new TextEncoder().encode('%PDF-1.7 esto no es un PDF'), 300),
    ).rejects.toBeInstanceOf(UnreadablePdfError);
  });

  it('más páginas que el máximo: TooManyPagesError sin leer el texto', async () => {
    const pdf = await pdfWithPages(Array.from({ length: 4 }, (_, i) => `p${i}`));
    // Una sola llamada: pdf.js se queda con el buffer que se le da (cada lectura de S3 trae uno nuevo).
    const error = await extractPages(pdf, 3).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TooManyPagesError);
    expect(error).toMatchObject({ pages: 4 });
  });
});
