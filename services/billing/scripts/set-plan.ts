// Cambia a mano el plan de una empresa, sin Stripe (para el ensayo, los tests y mientras no haya
// claves). Se usa a través de scripts/set-plan.sh, que pone la tabla y a qué LocalStack hablar:
//   bash scripts/set-plan.sh dev acme business
import { Plan } from '@answertrail/contracts';
import { awsClientConfig, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

import { createBillingStore } from '../src/store/billing-store';

const Args = z.tuple([
  z.string().regex(/^[a-z0-9-]{3,40}$/, 'companyId: minúsculas, números y guiones (3 a 40)'),
  Plan,
]);

const args = Args.safeParse(process.argv.slice(2));
if (!args.success) {
  console.error(`Uso: set-plan <companyId> <${Plan.options.join('|')}>`);
  console.error(z.prettifyError(args.error));
  process.exit(1);
}
const [companyId, plan] = args.data;
const { TABLE_NAME } = loadConfig(z.object({ TABLE_NAME: z.string() }));

const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
await createBillingStore(doc, TABLE_NAME).setPlan(companyId, plan);
console.log(
  `${companyId} está en ${plan}: el relay de billing se lo cuenta a usage, documents y accounts`,
);
