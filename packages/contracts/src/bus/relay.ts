// El relay del outbox: convierte los cambios de una tabla (su stream de DynamoDB) en eventos de
// EventBridge. Cada servicio solo dice qué cambio publica qué evento (`toEvents`); aquí se pone el
// sobre, se valida contra el contrato y se publica, registro a registro y en orden.
import { logger } from '@answertrail/lambda';
import {
  PutEventsCommand,
  type PutEventsCommandOutput,
  type PutEventsRequestEntry,
} from '@aws-sdk/client-eventbridge';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBBatchResponse, DynamoDBRecord, DynamoDBStreamEvent } from 'aws-lambda';

import { Events, type OutgoingEvent } from '../events';

/** Un cambio de la tabla, con sus imágenes ya como objetos normales (sin el formato de DynamoDB). */
export type StreamChange = {
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
  oldImage?: Record<string, unknown>;
  newImage?: Record<string, unknown>;
};

type RelayOptions = {
  /** El `Source` de los eventos, por ejemplo 'answertrail.documents'. */
  source: string;
  busName: string;
  eventBridge: { send(command: PutEventsCommand): Promise<PutEventsCommandOutput> };
  /** Las reglas del servicio: qué eventos salen de este cambio (casi siempre ninguno o uno). */
  toEvents: (change: StreamChange) => OutgoingEvent[];
};

// Las imágenes del stream tienen el formato de DynamoDB; aws-lambda y el SDK lo tipan por separado.
type Image = Parameters<typeof unmarshall>[0];

/**
 * Crea el handler del relay. Si un registro falla (EventBridge lo rechaza o se cae, o sus datos no
 * cumplen el contrato), lo devuelve como fallido y no sigue: AWS reintenta desde él, en orden, y
 * los anteriores no se repiten. Tras los reintentos, el lote va a la DLQ del trigger.
 */
export function createRelay(options: RelayOptions) {
  return async (event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> => {
    for (const record of event.Records) {
      try {
        await publish(record, options);
      } catch (error) {
        const sequenceNumber = record.dynamodb?.SequenceNumber ?? '';
        logger.error('No se pudo publicar un cambio: se reintenta desde él', {
          sequenceNumber,
          error,
        });
        return { batchItemFailures: [{ itemIdentifier: sequenceNumber }] };
      }
    }
    return { batchItemFailures: [] };
  };
}

async function publish(record: DynamoDBRecord, options: RelayOptions): Promise<void> {
  const events = options.toEvents(toChange(record));
  if (events.length === 0) return;

  // El eventId sale del registro: si AWS lo reintenta, el evento repetido trae el mismo id.
  const seconds = record.dynamodb?.ApproximateCreationDateTime ?? Date.now() / 1000;
  const occurredAt = new Date(seconds * 1000).toISOString();
  const entries: PutEventsRequestEntry[] = events.map((event, index) => ({
    Source: options.source,
    DetailType: event.type,
    EventBusName: options.busName,
    Detail: JSON.stringify({
      eventId: `${record.eventID}-${index}`,
      occurredAt,
      companyId: event.companyId,
      actorId: event.actorId,
      correlationId: event.correlationId,
      version: 1,
      data: Events[event.type].parse(event.data),
    }),
  }));

  const result = await options.eventBridge.send(new PutEventsCommand({ Entries: entries }));
  if (result.FailedEntryCount) {
    throw new Error(`EventBridge rechazó ${result.FailedEntryCount} evento(s)`);
  }
  events.forEach((event, index) =>
    logger.info('Evento publicado', {
      type: event.type,
      eventId: `${record.eventID}-${index}`,
      correlationId: event.correlationId,
    }),
  );
}

function toChange(record: DynamoDBRecord): StreamChange {
  if (!record.eventName) throw new Error('Registro del stream sin eventName');
  const { OldImage, NewImage } = record.dynamodb ?? {};
  return {
    eventName: record.eventName,
    oldImage: OldImage && unmarshall(OldImage as Image),
    newImage: NewImage && unmarshall(NewImage as Image),
  };
}
