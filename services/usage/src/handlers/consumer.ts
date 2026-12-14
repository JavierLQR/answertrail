// La Lambda `consumer` de usage: lleva las cuentas y contesta a la saga del cupo. Publica directo al
// bus después de escribir (como answering): si publicar falla, SQS lo reintenta y la reserva, que es
// idempotente, devuelve lo mismo.
import { type Delivery, onEvent, publish } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ConsumerConfig } from '../config';
import { handleUsageEvent, type UsageEvent } from '../domain/consumer';
import type { UsageDeps } from '../domain/types';
import { createUsageStore } from '../store/usage-store';

const config = loadConfig(ConsumerConfig);
const deps: UsageDeps = createUsageStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);
const bus = {
  eventBridge: new EventBridgeClient(awsClientConfig()),
  busName: config.EVENT_BUS_NAME,
  source: 'answertrail.usage',
};

/** El maxReceiveCount de la cola (services/usage/infra): en esa entrega, el último intento. */
const LAST_RECEIVE = 5;

async function handle(event: UsageEvent, delivery: Delivery) {
  const { outcome, publish: events } = await handleUsageEvent(event, deps, {
    lastAttempt: delivery.receiveCount >= LAST_RECEIVE,
  });
  for (const outgoing of events) await publish(bus, outgoing);
  // Rendirse no pasa callado: algo falló cinco veces seguidas.
  if (outcome === 'gave-up')
    logger.error('No se pudo reservar el cupo: se contesta sin cupo', {
      eventId: event.eventId,
      correlationId: event.correlationId,
    });
  logger.info('Evento atendido', {
    type: event.type,
    eventId: event.eventId,
    correlationId: event.correlationId,
    outcome,
  });
}

export const handler = onEvent(
  {
    QuestionnaireSubmitted: handle,
    QuestionAnswered: handle,
    DocumentIndexed: handle,
    DocumentDeleted: handle,
    PlanChanged: handle,
    CreditsPurchased: handle,
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
