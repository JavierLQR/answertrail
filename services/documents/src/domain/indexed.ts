// documents/indexed: cuando answering termina de indexar (o no puede), el documento pasa a READY o a
// FAILED. Las dos cosas solo valen desde INDEXING, así que un evento repetido o tardío no hace nada.
import type { ReceivedEvent } from '@answertrail/contracts';

import type { IndexedDeps } from './types';

export async function documentIndexed(
  event: ReceivedEvent<'DocumentIndexed'>,
  deps: IndexedDeps,
): Promise<void> {
  const ref = { companyId: event.companyId, documentId: event.data.documentId };
  await deps.markIndexed(ref, event.data.chunks);
}

export async function documentIndexFailed(
  event: ReceivedEvent<'DocumentIndexFailed'>,
  deps: IndexedDeps,
): Promise<void> {
  const ref = { companyId: event.companyId, documentId: event.data.documentId };
  // El relay publica DocumentFailed (etapa indexing) al ver el cambio a FAILED.
  await deps.failIndexing(ref, event.data.reason);
}
