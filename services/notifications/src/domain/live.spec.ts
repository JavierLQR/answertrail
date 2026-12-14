import type { LiveMessage, ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { forward, type LiveEvent, toLiveMessage } from './live';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const envelope = {
  eventId: 'ev-1',
  occurredAt: '2026-12-13T12:00:00.000Z',
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  version: 1 as const,
};
const event = <T extends LiveEvent['type']>(type: T, data: ReceivedEvent<T>['data']) =>
  ({ ...envelope, type, data }) as ReceivedEvent<T>;

describe('toLiveMessage', () => {
  it.each<[string, LiveEvent, LiveMessage]>([
    [
      'DocumentReceived → documento EXTRACTING (se está leyendo)',
      event('DocumentReceived', { documentId: DOC }),
      { kind: 'document', documentId: DOC, status: 'EXTRACTING' },
    ],
    [
      'QuestionnaireReceived → cuestionario PARSING (se está leyendo)',
      event('QuestionnaireReceived', { questionnaireId: QNR }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'PARSING' },
    ],
    [
      'DocumentTextExtracted → documento INDEXING',
      event('DocumentTextExtracted', {
        documentId: DOC,
        fileName: 'politica.pdf',
        textKey: `companies/acme/documents/${DOC}/text.json`,
        pages: 3,
      }),
      { kind: 'document', documentId: DOC, status: 'INDEXING' },
    ],
    [
      'DocumentIndexingProgress → documento INDEXING con su avance y la espera',
      event('DocumentIndexingProgress', {
        documentId: DOC,
        done: 10,
        total: 25,
        waitingUntil: '2026-12-13T13:00:00.000Z',
      }),
      {
        kind: 'document',
        documentId: DOC,
        status: 'INDEXING',
        done: 10,
        total: 25,
        waitingUntil: '2026-12-13T13:00:00.000Z',
      },
    ],
    [
      'DocumentIndexed → documento READY',
      event('DocumentIndexed', { documentId: DOC, chunks: 25 }),
      { kind: 'document', documentId: DOC, status: 'READY' },
    ],
    [
      'DocumentFailed → documento FAILED con el motivo',
      event('DocumentFailed', {
        documentId: DOC,
        stage: 'indexing',
        reason: 'la IA no está configurada',
      }),
      { kind: 'document', documentId: DOC, status: 'FAILED', reason: 'la IA no está configurada' },
    ],
    [
      'QuestionnaireParsed → cuestionario ANSWERING con su total',
      event('QuestionnaireParsed', { questionnaireId: QNR, total: 12 }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'ANSWERING', total: 12 },
    ],
    [
      'QuestionAnswered → la pregunta, con su estado (sin la respuesta: el mensaje es delgado)',
      event('QuestionAnswered', {
        questionnaireId: QNR,
        questionId: '0007',
        status: 'TO_REVIEW',
        answer: '',
        citations: [],
        reason: 'sin evidencia',
        tokens: 400,
      }),
      { kind: 'question', questionnaireId: QNR, questionId: '0007', status: 'TO_REVIEW' },
    ],
    [
      'QuestionDelayed → la pregunta WAITING con su hora',
      event('QuestionDelayed', {
        questionnaireId: QNR,
        questionId: '0007',
        reason: 'se acabó la cuota diaria de la IA',
        nextAttemptAt: '2026-12-13T13:00:00.000Z',
      }),
      {
        kind: 'question',
        questionnaireId: QNR,
        questionId: '0007',
        status: 'WAITING',
        nextAttemptAt: '2026-12-13T13:00:00.000Z',
      },
    ],
    [
      'QuestionnaireReady → cuestionario READY con las que quedan por revisar',
      event('QuestionnaireReady', { questionnaireId: QNR, answered: 9, toReview: 3 }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'READY', toReview: 3 },
    ],
    [
      'QuestionnaireApproved → cuestionario APPROVED',
      event('QuestionnaireApproved', { questionnaireId: QNR }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'APPROVED' },
    ],
    [
      'QuestionnaireFailed → cuestionario FAILED con el motivo',
      event('QuestionnaireFailed', { questionnaireId: QNR, reason: 'no tiene preguntas' }),
      {
        kind: 'questionnaire',
        questionnaireId: QNR,
        status: 'FAILED',
        reason: 'no tiene preguntas',
      },
    ],
    [
      'QuestionnaireSubmitted → cuestionario SUBMITTED (esperando cupo)',
      event('QuestionnaireSubmitted', { questionnaireId: QNR, questions: 12 }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'SUBMITTED' },
    ],
    [
      'QuestionnaireOutOfQuota → cuestionario NO_QUOTA (sin cupo)',
      event('QuestionnaireOutOfQuota', { questionnaireId: QNR }),
      { kind: 'questionnaire', questionnaireId: QNR, status: 'NO_QUOTA' },
    ],
    [
      'QuotaWarning → el uso del mes (la web avisa del 80 %)',
      event('QuotaWarning', { used: 40, limit: 50 }),
      { kind: 'usage', used: 40, limit: 50 },
    ],
  ])('%s', (_, input, expected) => {
    expect(toLiveMessage(input)).toEqual(expected);
  });
});

describe('el motivo, recortado', () => {
  it('un motivo largo se recorta a 500 caracteres: el aviso cabe en Pusher', () => {
    const message = toLiveMessage(
      event('QuestionnaireFailed', { questionnaireId: QNR, reason: 'x'.repeat(2000) }),
    );
    expect(message).toMatchObject({ reason: 'x'.repeat(500) });
  });
});

describe('forward', () => {
  it('manda el aviso al canal de la empresa del evento, y a ninguno más', async () => {
    const sent: { channel: string; message: LiveMessage }[] = [];

    await forward(
      { ...event('DocumentIndexed', { documentId: DOC, chunks: 3 }), companyId: 'beta' },
      {
        send: async (channel, message) => {
          sent.push({ channel, message });
          return 'sent';
        },
      },
    );

    expect(sent).toEqual([
      {
        channel: 'private-company-beta',
        message: { kind: 'document', documentId: DOC, status: 'READY' },
      },
    ]);
  });
});
