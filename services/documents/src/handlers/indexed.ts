// La Lambda `indexed`: su cola le trae DocumentIndexed y DocumentIndexFailed de answering.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { IndexedConfig } from '../config';
import { documentIndexed, documentIndexFailed } from '../domain/indexed';
import { createDocumentsStore } from '../store/documents-store';

const config = loadConfig(IndexedConfig);
const store = createDocumentsStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

export const handler = onEvent(
  {
    DocumentIndexed: (event) => documentIndexed(event, store),
    DocumentIndexFailed: (event) => documentIndexFailed(event, store),
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
