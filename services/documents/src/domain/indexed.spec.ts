import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { documentIndexed, documentIndexFailed } from './indexed';
import type { DocumentRecord } from './types';

const ref = { companyId: 'acme', documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW' };
const envelope = {
  eventId: 'ev-1',
  occurredAt: '2026-12-13T12:00:00.000Z',
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  version: 1 as const,
};
const indexed: ReceivedEvent<'DocumentIndexed'> = {
  ...envelope,
  type: 'DocumentIndexed',
  data: { documentId: ref.documentId, chunks: 42 },
};
const failed: ReceivedEvent<'DocumentIndexFailed'> = {
  ...envelope,
  type: 'DocumentIndexFailed',
  data: { documentId: ref.documentId, reason: 'no se pudo indexar: Gemini no responde' },
};

function indexing() {
  const fake = fakeDeps();
  const record: DocumentRecord = {
    ...ref,
    fileName: 'politica.pdf',
    size: 1234,
    status: 'INDEXING',
    pages: 3,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T12:00:00.000Z',
  };
  fake.documents.set(`${ref.companyId}/${ref.documentId}`, record);
  return { fake, current: () => fake.documents.get(`${ref.companyId}/${ref.documentId}`) };
}

describe('documents/indexed', () => {
  it('DocumentIndexed: el documento pasa a READY con sus trozos', async () => {
    const { fake, current } = indexing();
    await documentIndexed(indexed, fake.deps);
    expect(current()).toMatchObject({ status: 'READY', chunks: 42 });
  });

  it('DocumentIndexFailed: el documento pasa a FAILED con el motivo', async () => {
    const { fake, current } = indexing();
    await documentIndexFailed(failed, fake.deps);
    expect(current()).toMatchObject({
      status: 'FAILED',
      failureReason: 'no se pudo indexar: Gemini no responde',
    });
  });

  it('un evento repetido o tardío no cambia nada', async () => {
    const { fake, current } = indexing();
    await documentIndexed(indexed, fake.deps);
    await documentIndexed({ ...indexed, data: { ...indexed.data, chunks: 7 } }, fake.deps);
    await documentIndexFailed(failed, fake.deps);
    expect(current()).toMatchObject({ status: 'READY', chunks: 42 });
  });
});
