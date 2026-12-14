import type { ReceivedEvent } from '@answertrail/contracts';

import { PermanentAiError } from '../ai/errors';
import type { IndexingDeps } from './types';

/** Un documento borrado: fuera sus vectores (los ids empiezan por <documentId>#). */
export async function removeDocument(
  event: ReceivedEvent<'DocumentDeleted'>,
  deps: IndexingDeps,
): Promise<void> {
  try {
    await deps.deleteByPrefix(event.companyId, `${event.data.documentId}#`);
  } catch (error) {
    // Sin la IA configurada nunca se indexó nada: no hay vectores que borrar.
    if (error instanceof PermanentAiError) return;
    throw error;
  }
}
