// La Lambda `relay` de billing (el outbox): el stream de la tabla → PlanChanged, CreditsPurchased,
// TrialWillEnd y PaymentFailed en EventBridge.
import { createRelay } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';

import { RelayConfig } from '../config';
import { billingEvents } from '../domain/events';
import { toBillingChange } from '../store/billing-store';

const { EVENT_BUS_NAME } = loadConfig(RelayConfig);

export const handler = createRelay({
  source: 'answertrail.billing',
  busName: EVENT_BUS_NAME,
  eventBridge: new EventBridgeClient(awsClientConfig()),
  toEvents: (change) => {
    const parsed = toBillingChange(change);
    return parsed ? billingEvents(parsed) : [];
  },
});
