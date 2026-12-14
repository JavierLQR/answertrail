// Publica un UserJoined por cada persona que ya existía antes del relay de accounts (fase 2): así
// emails también las conoce. Se usa a través de scripts/publish-users.sh, que pone la tabla, el bus
// y a qué LocalStack hablar. Repetirlo no hace daño: emails guarda cada contacto por su userId.
import { publish } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

import { accountsEvents } from '../src/domain/events';
import { createAccountsStore } from '../src/store/accounts-store';

const { TABLE_NAME, EVENT_BUS_NAME } = loadConfig(
  z.object({ TABLE_NAME: z.string(), EVENT_BUS_NAME: z.string() }),
);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
const bus = {
  eventBridge: new EventBridgeClient(awsClientConfig()),
  busName: EVENT_BUS_NAME,
  source: 'answertrail.accounts',
};

let published = 0;
for (const user of await createAccountsStore(doc, TABLE_NAME).allUsers()) {
  // Las mismas reglas que el relay: una persona que "llega" es un UserJoined.
  for (const event of accountsEvents({ kind: 'user', eventName: 'INSERT', new: user })) {
    await publish(bus, event);
    published += 1;
  }
}
console.log(`Publicados ${published} UserJoined`);
