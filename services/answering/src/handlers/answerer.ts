// La Lambda `answerer`: su cola le trae QuestionReceived, y responde cada pregunta con el grafo.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { SQSClient } from '@aws-sdk/client-sqs';

import { answerQuestion } from '../answering/answer-question';
import { AnswererConfig } from '../config';
import { createAnswererDeps } from '../deps';

const config = loadConfig(AnswererConfig);
const deps = createAnswererDeps(config);

export const handler = onEvent(
  { QuestionReceived: (event, delivery) => answerQuestion(event, delivery, deps) },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
