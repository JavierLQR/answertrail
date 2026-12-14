import { describe, expect, it } from 'vitest';

import { companyChannel, LiveMessage, RealtimeAuthBody } from './realtime';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los contratos de tiempo real', () => {
  it('el canal de una empresa: private-company-<companyId>', () => {
    expect(companyChannel('acme')).toBe('private-company-acme');
  });

  it('RealtimeAuthBody: el socketId de Pusher (123.456) y un canal', () => {
    expect(
      RealtimeAuthBody.safeParse({ socketId: '123.456', channelName: 'private-company-acme' })
        .success,
    ).toBe(true);
    expect(
      RealtimeAuthBody.safeParse({ socketId: 'abc', channelName: 'private-company-acme' }).success,
    ).toBe(false);
    expect(RealtimeAuthBody.safeParse({ socketId: '1.2', channelName: '' }).success).toBe(false);
  });

  it('LiveMessage: cada kind con su estado', () => {
    for (const message of [
      { kind: 'document', documentId: DOC, status: 'INDEXING', done: 10, total: 25 },
      { kind: 'questionnaire', questionnaireId: QNR, status: 'READY', toReview: 2 },
      { kind: 'question', questionnaireId: QNR, questionId: '0007', status: 'TO_REVIEW' },
      {
        kind: 'question',
        questionnaireId: QNR,
        questionId: '0007',
        status: 'WAITING',
        nextAttemptAt: '2026-12-13T13:00:00.000Z',
      },
    ]) {
      expect(LiveMessage.safeParse(message).success).toBe(true);
    }
  });

  it('LiveMessage: el uso del mes (el aviso del 80 %) y los estados de la saga del cupo', () => {
    for (const message of [
      { kind: 'usage', used: 40, limit: 50 },
      { kind: 'questionnaire', questionnaireId: QNR, status: 'SUBMITTED' },
      { kind: 'questionnaire', questionnaireId: QNR, status: 'NO_QUOTA' },
    ]) {
      expect(LiveMessage.safeParse(message).success).toBe(true);
    }
    expect(LiveMessage.safeParse({ kind: 'usage', used: 40, limit: 0 }).success).toBe(false);
  });

  it('LiveMessage: un estado de otro kind, o un kind desconocido, no vale', () => {
    for (const message of [
      { kind: 'document', documentId: DOC, status: 'ANSWERED' },
      { kind: 'question', questionnaireId: QNR, questionId: '7', status: 'ANSWERED' },
      { kind: 'webhook', id: 'x' },
    ]) {
      expect(LiveMessage.safeParse(message).success).toBe(false);
    }
  });

  it('LiveMessage: un total 0 vale, y el motivo cabe en un aviso (500 caracteres como mucho)', () => {
    const base = { kind: 'document', documentId: DOC, status: 'FAILED' };
    expect(LiveMessage.safeParse({ ...base, done: 0, total: 0 }).success).toBe(true);
    expect(LiveMessage.safeParse({ ...base, reason: 'a'.repeat(500) }).success).toBe(true);
    expect(LiveMessage.safeParse({ ...base, reason: 'a'.repeat(501) }).success).toBe(false);
  });
});
