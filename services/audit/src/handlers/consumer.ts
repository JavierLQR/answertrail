// La Lambda `consumer` de audit: su cola le trae los eventos auditables de todos los servicios y
// cada uno deja su entrada en el historial de su empresa.
import { AUDITED_EVENTS, type AuditedEvent, type ReceivedEvent } from '@answertrail/contracts';
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ConsumerConfig } from '../config';
import { handleAuditEvent } from '../domain/consumer';
import { createAuditStore } from '../store/audit-store';

const config = loadConfig(ConsumerConfig);
const store = createAuditStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

async function handle(event: ReceivedEvent<AuditedEvent>) {
  const outcome = await handleAuditEvent(event, store);
  logger.info('Evento del historial', {
    type: event.type,
    eventId: event.eventId,
    correlationId: event.correlationId,
    outcome,
  });
}

// Uno por tipo auditable (la lista de los contratos): el mismo handler para todos.
const handlers = Object.fromEntries(AUDITED_EVENTS.map((type) => [type, handle])) as {
  [K in AuditedEvent]: (event: ReceivedEvent<K>) => Promise<void>;
};

export const handler = onEvent(handlers, {
  sqs: new SQSClient(awsClientConfig()),
  queueUrl: config.QUEUE_URL,
  dlqUrl: config.DLQ_URL,
});
