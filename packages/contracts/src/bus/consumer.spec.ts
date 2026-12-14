import { logger } from '@answertrail/lambda';
import type { ChangeMessageVisibilityCommand, SendMessageCommand } from '@aws-sdk/client-sqs';
import type { SQSEvent, SQSRecord } from 'aws-lambda';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { onEvent } from './consumer';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

/** Un mensaje de la cola: el evento tal como lo entrega EventBridge a SQS. */
function message(
  id: string,
  detailType: string,
  data: unknown,
  receiveCount = 1,
  errors?: number,
): SQSRecord {
  return {
    messageId: id,
    receiptHandle: `rh-${id}`,
    body: JSON.stringify({
      version: '0',
      id: `bus-${id}`,
      'detail-type': detailType,
      source: 'answertrail.documents',
      detail: {
        eventId: `ev-${id}`,
        occurredAt: '2026-12-13T12:00:00.000Z',
        companyId: 'acme',
        actorId: 'u_ana',
        correlationId: 'c-1',
        version: 1,
        data,
      },
    }),
    attributes: { ApproximateReceiveCount: String(receiveCount) },
    messageAttributes:
      errors === undefined
        ? {}
        : { 'answertrail-errors': { dataType: 'Number', stringValue: String(errors) } },
  } as unknown as SQSRecord;
}
const batch = (...Records: SQSRecord[]): SQSEvent => ({ Records });

function fakeSqs() {
  const commands: (ChangeMessageVisibilityCommand | SendMessageCommand)[] = [];
  return {
    commands,
    async send(command: ChangeMessageVisibilityCommand | SendMessageCommand) {
      commands.push(command);
      return {};
    },
  };
}
const options = (sqs = fakeSqs()) => ({
  sqs,
  queueUrl: 'https://sqs/q',
  dlqUrl: 'https://sqs/q-dlq',
});

describe('onEvent', () => {
  beforeAll(() => logger.setLogLevel('SILENT'));

  it('pasa a su handler el evento validado y su receiveCount', async () => {
    const handler = vi.fn(async () => undefined);
    const consume = onEvent({ DocumentDeleted: handler }, options());

    await expect(
      consume(batch(message('1', 'DocumentDeleted', { documentId: DOC }, 3))),
    ).resolves.toEqual({ batchItemFailures: [] });
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DocumentDeleted',
        companyId: 'acme',
        correlationId: 'c-1',
        data: { documentId: DOC },
      }),
      expect.objectContaining({ receiveCount: 3 }),
    );
  });

  it('un mensaje que no cumple el contrato va directo a la DLQ: no se reintenta', async () => {
    const sqs = fakeSqs();
    const handler = vi.fn(async () => undefined);
    const consume = onEvent({ DocumentDeleted: handler }, options(sqs));
    const bad = message('1', 'DocumentDeleted', { documentId: 'no-es-un-id' });

    await expect(consume(batch(bad))).resolves.toEqual({ batchItemFailures: [] });
    expect(handler).not.toHaveBeenCalled();
    expect(sqs.commands[0]!.input).toMatchObject({
      QueueUrl: 'https://sqs/q-dlq',
      MessageBody: bad.body,
    });
  });

  it('un tipo sin handler también va a la DLQ', async () => {
    const sqs = fakeSqs();
    const consume = onEvent({ DocumentDeleted: vi.fn() }, options(sqs));

    await expect(
      consume(batch(message('1', 'DocumentIndexed', { documentId: DOC, chunks: 1 }))),
    ).resolves.toEqual({ batchItemFailures: [] });
    expect(sqs.commands[0]!.input).toMatchObject({ QueueUrl: 'https://sqs/q-dlq' });
  });

  it('errorCount sale del atributo de las copias (0 en el original)', async () => {
    const seen: number[] = [];
    const consume = onEvent(
      { DocumentDeleted: async (_event, delivery) => void seen.push(delivery.errorCount) },
      options(),
    );

    await consume(
      batch(
        message('1', 'DocumentDeleted', { documentId: DOC }),
        message('2', 'DocumentDeleted', { documentId: DOC }, 1, 2),
      ),
    );
    expect(seen).toEqual([0, 2]);
  });

  it('retryAfterError encola una copia con un error más y el original se da por bueno', async () => {
    const sqs = fakeSqs();
    const consume = onEvent(
      { DocumentDeleted: (_event, delivery) => delivery.retryAfterError(60) },
      options(sqs),
    );
    const original = message('1', 'DocumentDeleted', { documentId: DOC }, 1, 1);

    await expect(consume(batch(original))).resolves.toEqual({ batchItemFailures: [] });
    expect(sqs.commands[0]!.input).toEqual({
      QueueUrl: 'https://sqs/q',
      MessageBody: original.body,
      DelaySeconds: 60,
      MessageAttributes: { 'answertrail-errors': { DataType: 'Number', StringValue: '2' } },
    });
  });

  it('remainingMs viene del contexto de la Lambda', async () => {
    let remaining = 0;
    const consume = onEvent(
      { DocumentDeleted: async (_event, delivery) => void (remaining = delivery.remainingMs()) },
      options(),
    );

    await consume(batch(message('1', 'DocumentDeleted', { documentId: DOC })), {
      getRemainingTimeInMillis: () => 4321,
    });
    expect(remaining).toBe(4321);
  });

  it('si el handler lanza, solo ese mensaje va en batchItemFailures', async () => {
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error('Gemini caído'))
      .mockResolvedValueOnce(undefined);
    const consume = onEvent({ DocumentDeleted: handler }, options());

    await expect(
      consume(
        batch(
          message('1', 'DocumentDeleted', { documentId: DOC }),
          message('2', 'DocumentDeleted', { documentId: DOC }),
        ),
      ),
    ).resolves.toEqual({ batchItemFailures: [{ itemIdentifier: '1' }] });
  });

  it('retryIn esconde el mensaje con ChangeMessageVisibility', async () => {
    const sqs = fakeSqs();
    const consume = onEvent(
      {
        DocumentDeleted: async (_event, delivery) => {
          await delivery.retryIn(3600);
        },
      },
      options(sqs),
    );

    await consume(batch(message('1', 'DocumentDeleted', { documentId: DOC })));
    expect(sqs.commands[0]!.input).toEqual({
      QueueUrl: 'https://sqs/q',
      ReceiptHandle: 'rh-1',
      VisibilityTimeout: 3600,
    });
  });
});
