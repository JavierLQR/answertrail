import { extractText } from 'unpdf';

/** El archivo no se puede leer como PDF (roto, con contraseña, o no es un PDF). */
export class UnreadablePdfError extends Error {
  constructor(cause: unknown) {
    super('No se pudo leer el PDF', { cause });
    this.name = 'UnreadablePdfError';
  }
}

/** El texto de cada página, en orden: la página 1 es la posición 0, y una en blanco sale ''. */
export async function extractPages(pdf: Uint8Array): Promise<string[]> {
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    return text;
  } catch (error) {
    throw new UnreadablePdfError(error);
  }
}
