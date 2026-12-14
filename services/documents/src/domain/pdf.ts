import { extractText, getDocumentProxy } from 'unpdf';

/** El archivo no se puede leer como PDF (roto, con contraseña, o no es un PDF). */
export class UnreadablePdfError extends Error {
  constructor(cause: unknown) {
    super('No se pudo leer el PDF', { cause });
    this.name = 'UnreadablePdfError';
  }
}

/** El PDF tiene más páginas de las que se aceptan. */
export class TooManyPagesError extends Error {
  constructor(readonly pages: number) {
    super(`El PDF tiene ${pages} páginas`);
    this.name = 'TooManyPagesError';
  }
}

/**
 * El texto de cada página, en orden: la página 1 es la posición 0, y una en blanco sale ''. Mira
 * cuántas páginas tiene antes de leerlas: contar es rápido, y leer miles agotaría el tiempo.
 */
export async function extractPages(pdf: Uint8Array, maxPages: number): Promise<string[]> {
  let document: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    document = await getDocumentProxy(pdf);
  } catch (error) {
    throw new UnreadablePdfError(error);
  }
  if (document.numPages > maxPages) throw new TooManyPagesError(document.numPages);
  try {
    const { text } = await extractText(document, { mergePages: false });
    return text;
  } catch (error) {
    throw new UnreadablePdfError(error);
  }
}
