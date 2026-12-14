// El extractor: S3 avisa de que llegó un PDF, y aquí se saca su texto página por página. Un archivo
// malo (roto, sin texto o demasiado largo) acaba en FAILED con su motivo, sin reintentos. Un fallo
// pasajero de S3 o DynamoDB se relanza, y S3 vuelve a llamar.
import { documentFiles } from './keys';
import { extractPages, TooManyPagesError, UnreadablePdfError } from './pdf';
import type { DocumentRef, ExtractorDeps } from './types';

/** Más páginas que esto no se indexan: un PDF así gastaría la cuota gratis de Gemini. */
const MAX_PAGES = 300;

const REASONS = {
  unreadable: 'no se pudo leer el PDF',
  tooManyPages: `demasiadas páginas (máximo ${MAX_PAGES})`,
  noText: 'sin texto (¿escaneado?)',
};

type Outcome = { outcome: 'extracted' | 'failed' | 'skipped'; correlationId?: string };

export async function extractDocument(ref: DocumentRef, deps: ExtractorDeps): Promise<Outcome> {
  const files = documentFiles(ref);
  // Reclamarlo vale desde PENDING o EXTRACTING: así un reintento de S3 lo retoma.
  const claimed = await deps.claimDocument(ref);
  if (!claimed) {
    // O ya se procesó (S3 avisó otra vez), o el documento ya no existe y su PDF es un huérfano
    // (por ejemplo, alguien reutilizó el permiso de subida tras borrarlo).
    if (!(await deps.getDocument(ref))) await deps.removeFiles([files.original]);
    return { outcome: 'skipped' };
  }
  const { correlationId } = claimed;
  // Si ya no estaba en EXTRACTING (lo borraron mientras se leía, u otra copia terminó), no falló.
  const fail = async (reason: string): Promise<Outcome> => ({
    outcome: (await deps.failExtraction(ref, reason)) ? 'failed' : 'skipped',
    correlationId,
  });

  const pdf = await deps.readFile(files.original);
  let pages: string[];
  try {
    pages = await extractPages(pdf, MAX_PAGES);
  } catch (error) {
    if (error instanceof UnreadablePdfError) return fail(REASONS.unreadable);
    if (error instanceof TooManyPagesError) return fail(REASONS.tooManyPages);
    throw error;
  }
  if (pages.every((page) => page.trim() === '')) return fail(REASONS.noText);

  await deps.writeText(files.text, { pages });
  if (await deps.finishExtraction(ref, pages.length))
    return { outcome: 'extracted', correlationId };
  // Ya no estaba en EXTRACTING. Si otra copia terminó antes, su text.json es este mismo: se queda.
  // Si lo borraron mientras se leía, el text.json que acabamos de escribir sería un huérfano con
  // el texto de un documento borrado: fuera, junto con el PDF.
  if (!(await deps.getDocument(ref))) await deps.removeFiles([files.original, files.text]);
  return { outcome: 'skipped', correlationId };
}
