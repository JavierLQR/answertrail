// La Lambda `indexer`: su cola le trae DocumentTextExtracted (indexar) y DocumentDeleted (borrar).
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { SQSClient } from '@aws-sdk/client-sqs';

import { IndexerConfig } from '../config';
import { createIndexingDeps } from '../deps';
import { indexDocument } from '../indexing/index-document';
import { removeDocument } from '../indexing/remove-document';

const config = loadConfig(IndexerConfig);
const deps = createIndexingDeps(config);

export const handler = onEvent(
  {
    DocumentTextExtracted: (event, delivery) => indexDocument(event, delivery, deps),
    DocumentDeleted: (event) => removeDocument(event, deps),
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
