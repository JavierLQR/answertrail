// La Lambda `limits` de documents: guarda el límite de documentos del plan de cada empresa cuando
// billing publica PlanChanged. Bajar de plan no borra nada: solo no deja subir más (409).
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { LimitsConfig } from '../config';
import { createDocumentsStore } from '../store/documents-store';

const config = loadConfig(LimitsConfig);
const store = createDocumentsStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

export const handler = onEvent(
  {
    PlanChanged: async ({ companyId, eventId, occurredAt, data }) => {
      const saved = await store.saveDocumentLimit(companyId, data.limits.documents, occurredAt);
      logger.info('Límite de documentos', { eventId, plan: data.plan, saved });
    },
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
