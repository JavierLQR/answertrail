import { logger } from '@answertrail/lambda';
import type { PutEventsCommand, PutEventsCommandOutput } from '@aws-sdk/client-eventbridge';
import { marshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBRecord, DynamoDBStreamEvent } from 'aws-lambda';
import { beforeAll, describe, expect, it } from 'vitest';

import type { OutgoingEvent } from '../events';
import { createRelay, type StreamChange } from './relay';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

/** Un registro del stream de DynamoDB, con sus imágenes en el formato del stream. */
function streamRecord(
  sequence: string,
  change: Omit<StreamChange, 'eventName'> & { eventName?: StreamChange['eventName'] },
): DynamoDBRecord {
  return {
    eventID: `ev-${sequence}`,
    eventName: change.eventName ?? 'MODIFY',
    dynamodb: {
      SequenceNumber: sequence,
      ApproximateCreationDateTime: Date.parse('2026-12-13T12:00:00Z') / 1000,
      OldImage: change.oldImage && marshall(change.oldImage),
      NewImage: change.newImage && marshall(change.newImage),
    },
  } as DynamoDBRecord; // las imágenes del SDK y las de aws-lambda son el mismo formato con otro tipo
}

const stream = (...Records: DynamoDBRecord[]): DynamoDBStreamEvent => ({ Records });

/** Un EventBridge falso: guarda los comandos y responde, por orden, bien, rechazado o caído. */
function fakeEventBridge(results: Array<'ok' | 'rejected' | 'throws'> = []) {
  const commands: PutEventsCommand[] = [];
  return {
    commands,
    async send(command: PutEventsCommand): Promise<PutEventsCommandOutput> {
      commands.push(command);
      const result = results.shift() ?? 'ok';
      if (result === 'throws') throw new Error('EventBridge caído');
      return { FailedEntryCount: result === 'rejected' ? 1 : 0, Entries: [], $metadata: {} };
    },
  };
}

/** La regla de los tests: cada ítem borrado es un DocumentDeleted. */
const deletedDocuments = (change: StreamChange): OutgoingEvent[] =>
  change.eventName === 'REMOVE' && change.oldImage
    ? [
        {
          type: 'DocumentDeleted',
          companyId: String(change.oldImage.companyId),
          actorId: null,
          correlationId: String(change.oldImage.correlationId),
          data: { documentId: String(change.oldImage.documentId) },
        },
      ]
    : [];

const removed = (sequence: string) =>
  streamRecord(sequence, {
    eventName: 'REMOVE',
    oldImage: { companyId: 'acme', documentId: DOC, correlationId: `c-${sequence}` },
  });

describe('createRelay', () => {
  // Los fallos se loguean como errores: aquí son los casos que se prueban, no ruido.
  beforeAll(() => logger.setLogLevel('SILENT'));

  it('publica lo que devuelven las reglas, con el sobre', async () => {
    const eventBridge = fakeEventBridge();
    const relay = createRelay({
      source: 'answertrail.test',
      busName: 'bus',
      eventBridge,
      toEvents: deletedDocuments,
    });

    await expect(relay(stream(removed('1')))).resolves.toEqual({ batchItemFailures: [] });

    const [entry] = eventBridge.commands[0]!.input.Entries!;
    expect(entry).toMatchObject({
      Source: 'answertrail.test',
      DetailType: 'DocumentDeleted',
      EventBusName: 'bus',
    });
    expect(JSON.parse(entry!.Detail!)).toEqual({
      eventId: 'ev-1-0',
      occurredAt: '2026-12-13T12:00:00.000Z',
      companyId: 'acme',
      actorId: null,
      correlationId: 'c-1',
      version: 1,
      data: { documentId: DOC },
    });
  });

  it('un cambio sin eventos no publica nada', async () => {
    const eventBridge = fakeEventBridge();
    const relay = createRelay({ source: 's', busName: 'bus', eventBridge, toEvents: () => [] });

    await expect(
      relay(stream(streamRecord('1', { eventName: 'INSERT', newImage: { a: 1 } }))),
    ).resolves.toEqual({ batchItemFailures: [] });
    expect(eventBridge.commands).toHaveLength(0);
  });

  it('si EventBridge rechaza el 2.º registro, se reintenta desde él y el 3.º no sale', async () => {
    const eventBridge = fakeEventBridge(['ok', 'rejected']);
    const relay = createRelay({
      source: 's',
      busName: 'bus',
      eventBridge,
      toEvents: deletedDocuments,
    });

    await expect(relay(stream(removed('1'), removed('2'), removed('3')))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: '2' }],
    });
    expect(eventBridge.commands).toHaveLength(2);
  });

  it('si EventBridge se cae, el registro también se reintenta', async () => {
    const eventBridge = fakeEventBridge(['throws']);
    const relay = createRelay({
      source: 's',
      busName: 'bus',
      eventBridge,
      toEvents: deletedDocuments,
    });

    await expect(relay(stream(removed('1'), removed('2')))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: '1' }],
    });
  });

  it('datos que no cumplen el contrato: el registro falla sin publicar', async () => {
    const eventBridge = fakeEventBridge();
    const relay = createRelay({
      source: 's',
      busName: 'bus',
      eventBridge,
      toEvents: () => [
        {
          type: 'DocumentDeleted',
          companyId: 'acme',
          actorId: null,
          correlationId: 'c',
          data: { documentId: 'no-es-un-id' },
        },
      ],
    });

    await expect(relay(stream(removed('1')))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: '1' }],
    });
    expect(eventBridge.commands).toHaveLength(0);
  });

  it('un sobre sin empresa tampoco se publica: se valida el evento entero, no solo data', async () => {
    const eventBridge = fakeEventBridge();
    const relay = createRelay({
      source: 's',
      busName: 'bus',
      eventBridge,
      toEvents: (change) => deletedDocuments(change).map((event) => ({ ...event, companyId: '' })),
    });

    await expect(relay(stream(removed('1')))).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: '1' }],
    });
    expect(eventBridge.commands).toHaveLength(0);
  });
});
