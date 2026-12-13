// El extractor: S3 avisa de que llegó un PDF, y aquí se saca su texto página por página. Un archivo
// malo (roto, sin texto o demasiado largo) acaba en FAILED con su motivo, sin reintentos. Un fallo
// pasajero de S3 o DynamoDB se relanza, y S3 vuelve a llamar.
import { documentFiles } from './keys';
import { extractPages, UnreadablePdfError } from './pdf';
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
  const fail = async (reason: string): Promise<Outcome> => {
    await deps.failExtraction(ref, reason);
    return { outcome: 'failed', correlationId };
  };

  const pdf = await deps.readFile(files.original);
  let pages: string[];
  try {
    pages = await extractPages(pdf);
  } catch (error) {
    if (error instanceof UnreadablePdfError) return fail(REASONS.unreadable);
    throw error;
  }
  if (pages.length > MAX_PAGES) return fail(REASONS.tooManyPages);
  if (pages.every((page) => page.trim() === '')) return fail(REASONS.noText);

  await deps.writeText(files.text, { pages });
  // Si ya no estaba en EXTRACTING (otra copia terminó antes, o lo borraron), no se toca text.json:
  // una copia simultánea escribe la misma clave, y borrarlo dejaría a la otra sin texto.
  const finished = await deps.finishExtraction(ref, pages.length);
  return { outcome: finished ? 'extracted' : 'skipped', correlationId };
}
