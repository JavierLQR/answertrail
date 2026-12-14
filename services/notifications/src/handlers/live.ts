// La Lambda `live`: su cola le trae los eventos que la web enseña, y los reenvía a Pusher.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { SQSClient } from '@aws-sdk/client-sqs';

import { LiveConfig } from '../config';
import { forward, type LiveDeps, type LiveEvent } from '../domain/live';
import { createLiveSender, pusherFrom } from '../pusher';

const config = loadConfig(LiveConfig);
const deps: LiveDeps = { send: createLiveSender(pusherFrom(config.PUSHER_PARAM)) };
const live = async (event: LiveEvent) => {
  const outcome = await forward(event, deps);
  const about = { type: event.type, eventId: event.eventId, correlationId: event.correlationId };
  logger.info(outcome === 'sent' ? 'Aviso en vivo enviado' : 'Aviso en vivo descartado', about);
};

export const handler = onEvent(
  {
    DocumentReceived: live,
    DocumentTextExtracted: live,
    DocumentIndexingProgress: live,
    DocumentIndexed: live,
    DocumentFailed: live,
    QuestionnaireReceived: live,
    QuestionnaireParsed: live,
    QuestionAnswered: live,
    QuestionDelayed: live,
    QuestionnaireReady: live,
    QuestionnaireApproved: live,
    QuestionnaireFailed: live,
    QuestionnaireSubmitted: live,
    QuestionnaireOutOfQuota: live,
    QuotaWarning: live,
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
