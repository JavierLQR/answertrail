// La Lambda `limits` de accounts: guarda el límite de personas del plan de cada empresa cuando
// billing publica PlanChanged. Bajar de plan no quita a nadie: solo no deja invitar más (409).
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { LimitsConfig } from '../config';
import { createAccountsStore } from '../store/accounts-store';

const config = loadConfig(LimitsConfig);
const store = createAccountsStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

export const handler = onEvent(
  {
    PlanChanged: async ({ companyId, eventId, occurredAt, data }) => {
      const saved = await store.saveSeatLimit(companyId, data.limits.seats, occurredAt);
      logger.info('Límite de personas', { eventId, plan: data.plan, saved });
    },
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
