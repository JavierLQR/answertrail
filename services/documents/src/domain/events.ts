// Las reglas del relay de documents: qué cambio de la tabla publica qué evento. El sobre, la
// validación y la publicación los pone createRelay.
import type { OutgoingEvent } from '@answertrail/contracts';

import { documentFiles } from './keys';
import type { DocumentChange } from './types';

export function documentEvents({ eventName, old, new: current }: DocumentChange): OutgoingEvent[] {
  if (eventName === 'REMOVE') {
    // Un PENDING borrado es una subida abandonada (el TTL): nadie más sabe de ese documento. Quién
    // lo borró lo apunta la API justo antes (fase 4); los de antes no lo dicen.
    if (!old || old.status === 'PENDING') return [];
    return [
      {
        type: 'DocumentDeleted',
        companyId: old.companyId,
        actorId: old.deletedBy ?? null,
        correlationId: old.correlationId,
        data: { documentId: old.documentId, fileName: old.fileName },
      },
    ];
  }
  if (eventName !== 'MODIFY' || !old || !current) return [];

  const envelope = {
    companyId: current.companyId,
    actorId: current.uploadedBy,
    correlationId: current.correlationId,
  };
  if (old.status === 'PENDING' && current.status === 'EXTRACTING') {
    const data = { documentId: current.documentId, fileName: current.fileName };
    return [{ ...envelope, type: 'DocumentReceived', data }];
  }
  if (old.status === 'EXTRACTING' && current.status === 'INDEXING') {
    return [
      {
        ...envelope,
        type: 'DocumentTextExtracted',
        data: {
          documentId: current.documentId,
          fileName: current.fileName,
          textKey: documentFiles(current).text,
          pages: current.pages ?? 0, // siempre las hay al pasar a INDEXING; 0 no cumpliría el contrato
        },
      },
    ];
  }
  if (current.status === 'FAILED' && old.status !== 'FAILED') {
    return [
      {
        ...envelope,
        type: 'DocumentFailed',
        data: {
          documentId: current.documentId,
          stage: old.status === 'INDEXING' ? 'indexing' : 'extraction',
          reason: current.failureReason ?? '',
          fileName: current.fileName,
        },
      },
    ];
  }
  return [];
}
