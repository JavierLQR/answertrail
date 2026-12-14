// La Lambda `relay` de accounts (el outbox, desde la fase 2): el stream de la tabla → eventos del
// equipo en EventBridge (UserInvited, UserJoined, UserRemoved), que escucha emails.
import { createRelay } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';

import { RelayConfig } from '../config';
import { accountsEvents } from '../domain/events';
import { toAccountsChange } from '../store/accounts-store';

const { EVENT_BUS_NAME } = loadConfig(RelayConfig);

export const handler = createRelay({
  source: 'answertrail.accounts',
  busName: EVENT_BUS_NAME,
  eventBridge: new EventBridgeClient(awsClientConfig()),
  toEvents: (change) => {
    const parsed = toAccountsChange(change);
    return parsed ? accountsEvents(parsed) : [];
  },
});
