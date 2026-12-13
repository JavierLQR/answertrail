// Da de alta una empresa con su primer admin. Se usa a través de scripts/create-company.sh, que pone
// el nombre de la tabla y a qué LocalStack hablar:
//   bash scripts/create-company.sh dev acme "Acme" ana@acme.com "Ana"
import { awsClientConfig, HttpError, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

import { createAccountsStore } from '../src/store/accounts-store';

const Args = z.tuple([
  z.string().regex(/^[a-z0-9-]{3,40}$/, 'companyId: minúsculas, números y guiones (3 a 40)'),
  z.string().min(1, 'falta el nombre de la empresa'),
  z.email('el email del admin no es válido'),
  z.string().min(1, 'falta el nombre del admin'),
]);

const args = Args.safeParse(process.argv.slice(2));
if (!args.success) {
  console.error('Uso: create-company <companyId> <empresa> <email del admin> <nombre del admin>');
  console.error(z.prettifyError(args.error));
  process.exit(1);
}
const [companyId, companyName, adminEmail, adminName] = args.data;
const { TABLE_NAME } = loadConfig(z.object({ TABLE_NAME: z.string() }));

const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
try {
  const { userId } = await createAccountsStore(doc, TABLE_NAME).createCompany({
    companyId,
    companyName,
    adminEmail,
    adminName,
  });
  console.log(userId);
} catch (error) {
  if (error instanceof HttpError) {
    console.error(`${error.status} ${error.code}: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
