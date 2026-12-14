import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';

import type { Chunk } from './types';

// Trozos de unos 1.000 caracteres que se solapan 150: una frase partida entre dos trozos sigue
// entera en alguno de ellos.
const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000, chunkOverlap: 150 });

/** Corta el texto página a página (cada trozo sabe su página) e ids <documentId>#0, #1… */
export async function chunkPages(documentId: string, pages: string[]): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  for (const [index, page] of pages.entries()) {
    for (const text of await splitter.splitText(page)) {
      if (text.trim()) chunks.push({ id: `${documentId}#${chunks.length}`, text, page: index + 1 });
    }
  }
  return chunks;
}
