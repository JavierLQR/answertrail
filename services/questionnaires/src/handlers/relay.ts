// La Lambda `relay` de questionnaires (el outbox): el stream de la tabla → eventos en EventBridge.
import { createRelay } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';

import { RelayConfig } from '../config';
import { questionnaireEvents } from '../domain/events';
import { toQuestionnaireChange } from '../store/questionnaires-store';

const { EVENT_BUS_NAME } = loadConfig(RelayConfig);

export const handler = createRelay({
  source: 'answertrail.questionnaires',
  busName: EVENT_BUS_NAME,
  eventBridge: new EventBridgeClient(awsClientConfig()),
  toEvents: (change) => {
    const parsed = toQuestionnaireChange(change);
    return parsed ? questionnaireEvents(parsed) : [];
  },
});
