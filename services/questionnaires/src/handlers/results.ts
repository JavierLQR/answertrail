// La Lambda `results`: su cola le trae QuestionAnswered y QuestionDelayed de answering.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ResultsConfig } from '../config';
import { questionAnswered, questionDelayed } from '../domain/results';
import { createQuestionnairesStore } from '../store/questionnaires-store';

const config = loadConfig(ResultsConfig);
const store = createQuestionnairesStore(
  DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
  config.TABLE_NAME,
);

export const handler = onEvent(
  {
    QuestionAnswered: (event) => questionAnswered(event, store),
    QuestionDelayed: (event) => questionDelayed(event, store),
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
