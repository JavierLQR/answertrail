// La Lambda `quota` de questionnaires: la respuesta de usage a la saga del cupo.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { QuotaConfig } from '../config';
import { handleQuota } from '../domain/quota';
import { createQuestionnairesStore } from '../store/questionnaires-store';

const config = loadConfig(QuotaConfig);
const store = createQuestionnairesStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

const quota = async (event: Parameters<typeof handleQuota>[0]) => {
  const outcome = await handleQuota(event, store);
  logger.info('Respuesta del cupo atendida', {
    type: event.type,
    eventId: event.eventId,
    correlationId: event.correlationId,
    questionnaireId: event.data.questionnaireId,
    outcome,
  });
};

export const handler = onEvent(
  { QuotaReserved: quota, QuotaRejected: quota },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
