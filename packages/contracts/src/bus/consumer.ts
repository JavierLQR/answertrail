// El envoltorio de todo consumidor: una Lambda que lee su cola SQS, donde EventBridge deja los eventos
// que le interesan. Valida cada uno contra su contrato, lo pasa a su handler y devuelve los que
// fallaron, para que SQS solo reintente esos (fallos parciales).
// - Un mensaje que no cumple su contrato no se reintenta: va directo a la DLQ (salta su alarma).
// - Los errores que no son de esperar se cuentan en un atributo de la copia que se vuelve a encolar
//   (retryAfterError), así las esperas de cuota no gastan intentos.
import { logger } from '@answertrail/lambda';
import { ChangeMessageVisibilityCommand, SendMessageCommand } from '@aws-sdk/client-sqs';
import type { SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { z } from 'zod';

import { EventEnvelope, Events, type EventType, type ReceivedEvent } from '../events';
import { parseJson } from '../json';

/** Cómo llegó el mensaje y qué se puede hacer con él. */
export type Delivery = {
  /** En qué recepción va este mensaje (sube con cada reintento y con cada espera). */
  receiveCount: number;
  /** Cuántos errores (no esperas) lleva ya este evento: viaja en las copias que se reencolan. */
  errorCount: number;
  /** Milisegundos que le quedan a la Lambda (Infinity fuera de Lambda). */
  remainingMs(): number;
  /** Esconde el mensaje `seconds` segundos (una espera); después, el handler lanza para no borrarlo. */
  retryIn(seconds: number): Promise<void>;
  /** Encola una copia con un error más, que llega en `delaySeconds`; el original se da por bueno. */
  retryAfterError(delaySeconds: number): Promise<void>;
};

type SqsLike = {
  send(command: ChangeMessageVisibilityCommand | SendMessageCommand): Promise<unknown>;
};
type LambdaContext = { getRemainingTimeInMillis(): number };

type Handlers<T extends EventType> = {
  [K in T]: (event: ReceivedEvent<K>, delivery: Delivery) => Promise<void>;
};

const ERRORS_ATTRIBUTE = 'answertrail-errors';
const MAX_DELAY_SECONDS = 900; // el máximo de SQS

// Lo que EventBridge deja en la cola: el evento entero, con el nuestro en `detail`.
const BusMessage = z.object({ 'detail-type': z.string(), detail: z.unknown() });

export function onEvent<T extends EventType>(
  handlers: Handlers<T>,
  options: { sqs: SqsLike; queueUrl: string; dlqUrl: string },
): (event: SQSEvent, context?: LambdaContext) => Promise<SQSBatchResponse> {
  return async (event, context) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        await handle(record, context);
      } catch {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };

  async function handle(record: SQSRecord, context?: LambdaContext): Promise<void> {
    let received: ReceivedEvent<T>;
    try {
      received = parse(record.body);
    } catch (error) {
      // Un dato inválido no se arregla reintentando: a la DLQ, y el original se da por bueno.
      logger.error('Evento inválido: va a la DLQ sin reintentos', {
        messageId: record.messageId,
        error,
      });
      await options.sqs.send(
        new SendMessageCommand({ QueueUrl: options.dlqUrl, MessageBody: record.body }),
      );
      return;
    }

    const errorCount = Number(record.messageAttributes?.[ERRORS_ATTRIBUTE]?.stringValue ?? 0);
    let waiting: number | undefined;
    const delivery: Delivery = {
      receiveCount: Number(record.attributes.ApproximateReceiveCount),
      errorCount,
      remainingMs: () => context?.getRemainingTimeInMillis() ?? Number.POSITIVE_INFINITY,
      retryIn: async (seconds) => {
        waiting = seconds;
        await options.sqs.send(
          new ChangeMessageVisibilityCommand({
            QueueUrl: options.queueUrl,
            ReceiptHandle: record.receiptHandle,
            VisibilityTimeout: seconds,
          }),
        );
      },
      retryAfterError: async (delaySeconds) => {
        await options.sqs.send(
          new SendMessageCommand({
            QueueUrl: options.queueUrl,
            MessageBody: record.body,
            DelaySeconds: Math.min(delaySeconds, MAX_DELAY_SECONDS),
            MessageAttributes: {
              [ERRORS_ATTRIBUTE]: { DataType: 'Number', StringValue: String(errorCount + 1) },
            },
          }),
        );
      },
    };
    const about = {
      type: received.type,
      eventId: received.eventId,
      correlationId: received.correlationId,
    };

    try {
      // El tipo ya se comprobó al leerlo: TypeScript no puede ligar `type` con su handler por sí solo.
      await (handlers[received.type] as (e: ReceivedEvent<T>, d: Delivery) => Promise<void>)(
        received,
        delivery,
      );
    } catch (error) {
      if (waiting !== undefined) logger.warn('Evento en espera', { ...about, seconds: waiting });
      else logger.error('No se pudo procesar un evento: SQS lo reintentará', { ...about, error });
      throw error;
    }
  }

  function parse(body: string): ReceivedEvent<T> {
    const message = parseJson(BusMessage, body);
    const type = message['detail-type'];
    if (!(type in handlers)) throw new Error(`Nadie escucha ${type} en esta cola`);
    const schema = EventEnvelope.extend({ data: Events[type as T] });
    return { ...schema.parse(message.detail), type } as ReceivedEvent<T>;
  }
}
