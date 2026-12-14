// La Lambda `relay` de documents (el outbox): el stream de la tabla → eventos en EventBridge.
import { createRelay } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';

import { RelayConfig } from '../config';
import { documentEvents } from '../domain/events';
import { parseDocumentImage } from '../store/documents-store';

const { EVENT_BUS_NAME } = loadConfig(RelayConfig);

export const handler = createRelay({
  source: 'answertrail.documents',
  busName: EVENT_BUS_NAME,
  eventBridge: new EventBridgeClient(awsClientConfig()),
  toEvents: ({ eventName, oldImage, newImage }) =>
    documentEvents({
      eventName,
      old: oldImage && parseDocumentImage(oldImage),
      new: newImage && parseDocumentImage(newImage),
    }),
});
