// Publica un UserJoined sin autor por cada persona que ya existía antes del relay de accounts
// (fase 2) o de audit (fase 4): así emails guarda su contacto y audit aprende su nombre, sin anotar
// que entró. Se usa a través de scripts/publish-users.sh, que pone la tabla, el bus y a qué
// LocalStack hablar. Repetirlo no hace daño: los dos guardan cada persona por su userId.
import { publish } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

import { knownUserEvents } from '../src/domain/events';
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
  for (const event of knownUserEvents(user)) {
    await publish(bus, event);
    published += 1;
  }
}
console.log(`Publicados ${published} UserJoined`);
