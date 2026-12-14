// emails desplegado, de punta a punta: una invitación de verdad (accounts → su relay → UserInvited),
// el contacto que deja UserJoined, un QuestionnaireReady de esa persona, la baja con un enlace de
// verdad y un evento repetido. Sin claves de Brevo, cada correo queda "SKIPPED no-key"; con ellas
// (sandbox), "SANDBOX". Las sesiones se firman con la clave privada de SSM.
//   npm run test:int -- emails        (ver scripts/test-int.sh)
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createAccessTokenSigner } from '@answertrail/auth';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signUnsubscribe } from '../src/domain/unsubscribe';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- emails)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const ssm = new SSMClient(aws);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const table = `answertrail-emails-${env}`;
const companyId = `it-${Date.now()}-em`;
let adminId: string;
let session: string;
/** Las invitaciones que hace la prueba: se cancelan al final. */
const invited: string[] = [];

const parameter = async (Name: string) =>
  (await ssm.send(new GetParameterCommand({ Name, WithDecryption: true }))).Parameter!.Value!;

/** Espera (hasta `seconds`) a que `read` devuelva algo. */
async function eventually<T>(read: () => Promise<T | undefined>, seconds = 30): Promise<T> {
  for (let i = 0; i < seconds; i += 1) {
    const found = await read();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('No llegó a tiempo');
}

/** Los envíos apuntados de la empresa de la prueba. */
async function sends(): Promise<Record<string, unknown>[]> {
  const { Items = [] } = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :send)',
      ExpressionAttributeValues: { ':pk': `COMPANY#${companyId}`, ':send': 'SEND#' },
      ConsistentRead: true,
    }),
  );
  return Items;
}

const contact = async (userId: string) =>
  (
    await doc.send(
      new GetCommand({
        TableName: table,
        Key: { PK: `COMPANY#${companyId}`, SK: `CONTACT#${userId}` },
      }),
    )
  ).Item;

/** Publica un QuestionnaireReady de la persona `actorId`, como el relay de questionnaires. */
async function ready(actorId: string, eventId: string = randomUUID()): Promise<string> {
  await new EventBridgeClient(aws).send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: `answertrail-${env}`,
          Source: 'answertrail.questionnaires',
          DetailType: 'QuestionnaireReady',
          Detail: JSON.stringify({
            eventId,
            occurredAt: new Date().toISOString(),
            companyId,
            actorId,
            correlationId: randomUUID(),
            version: 1,
            data: { questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW', answered: 3, toReview: 1 },
          }),
        },
      ],
    }),
  );
  return eventId;
}

const sendOf = (eventId: string) =>
  eventually(async () => {
    const found = (await sends()).find((item) => item.SK === `SEND#${eventId}`);
    return found && found.status !== 'SENDING' ? found : undefined;
  });

beforeAll(async () => {
  // La empresa y su admin, con el script de accounts: su relay publica el UserJoined del admin.
  adminId = execFileSync(
    'npm',
    [
      'run',
      '-s',
      'create-company',
      '-w',
      'services/accounts',
      '--',
      companyId,
      'Correos',
      `${companyId}@example.com`,
      'Ana',
    ],
    {
      cwd: new URL('../../..', import.meta.url).pathname,
      env: {
        ...process.env,
        TABLE_NAME: `answertrail-accounts-${env}`,
        AWS_ENDPOINT_URL: endpoint,
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
        AWS_REGION: 'us-east-1',
      },
    },
  )
    .toString()
    .trim();
  // Sin límite de personas (lo que dejaría el PlanChanged de Enterprise): en free no se invita.
  await doc.send(
    new PutCommand({
      TableName: `answertrail-accounts-${env}`,
      Item: {
        PK: `COMPANY#${companyId}`,
        SK: 'LIMITS',
        type: 'limits',
        planAt: new Date().toISOString(),
      },
    }),
  );
  const sign = createAccessTokenSigner(await parameter(`/answertrail/${env}/jwt/private-key`));
  session = await sign({ userId: adminId, companyId, role: 'admin' });
}, 60_000);

// Al terminar: las invitaciones se cancelan por la API y lo de emails se borra. La empresa y su
// admin se quedan en accounts (empresas it-…), como los cuestionarios de prueba.
afterAll(async () => {
  for (const email of invited) {
    await fetch(`${apiBase}/team/invites/${encodeURIComponent(email)}`, {
      method: 'DELETE',
      headers: { cookie: `at_session=${session}` },
    });
  }
  const { Items = [] } = await doc.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `COMPANY#${companyId}` },
    }),
  );
  for (const { PK, SK } of Items) {
    await doc.send(new DeleteCommand({ TableName: table, Key: { PK, SK } }));
  }
});

describe('emails desplegado, de punta a punta', () => {
  it('el UserJoined del admin (create-company → relay de accounts) deja su contacto', async () => {
    const saved = await eventually(() => contact(adminId));
    expect(saved).toMatchObject({ email: `${companyId}@example.com`, name: 'Ana', role: 'admin' });
  }, 60_000); // relay → bus → cola → consumer: con Lambdas en frío, más de los 5 s de Vitest

  it('una invitación de verdad → UserInvited → su correo, apuntado (sin clave: SKIPPED no-key)', async () => {
    const email = `bob-${companyId}@example.com`;
    invited.push(email);
    const response = await fetch(`${apiBase}/team/invites`, {
      method: 'POST',
      headers: { cookie: `at_session=${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email, role: 'member' }),
    });
    expect(response.status).toBe(201);
    const sent = await eventually(async () => {
      const found = (await sends()).find((item) => item.to === email);
      return found && found.status !== 'SENDING' ? found : undefined;
    });
    expect(sent).toMatchObject({
      template: 'invitation',
      status: expect.stringMatching(/^(SKIPPED|SANDBOX|SENT)$/),
    });
    if (sent.status === 'SKIPPED') expect(sent.reason).toBe('no-key');
  }, 60_000);

  it('QuestionnaireReady de quien lo subió → su correo; el mismo evento otra vez, una sola vez', async () => {
    await eventually(() => contact(adminId));
    const eventId = await ready(adminId);
    const sent = await sendOf(eventId);
    expect(sent).toMatchObject({ template: 'questionnaire-ready', to: `${companyId}@example.com` });
    await ready(adminId, eventId); // al menos una vez: llega repetido
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const again = (await sends()).filter((item) => item.SK === `SEND#${eventId}`);
    expect(again).toHaveLength(1);
    expect(again[0]?.status).toBe(sent.status);
  }, 60_000);

  it('la baja con un enlace de verdad: GET enseña el botón, POST da de baja, y el siguiente se salta', async () => {
    const secret = await parameter(`/answertrail/${env}/emails/unsubscribe-secret`);
    const url = `${apiBase}/emails/unsubscribe?token=${signUnsubscribe(companyId, adminId, secret)}`;
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<form method="post">');
    expect((await contact(adminId))?.unsubscribedAt).toBeUndefined();

    // La baja de un clic de los clientes de correo (RFC 8058): un formulario con List-Unsubscribe.
    const done = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Listo');
    expect((await contact(adminId))?.unsubscribedAt).toEqual(expect.any(String));

    const skipped = await sendOf(await ready(adminId));
    expect(skipped).toMatchObject({ status: 'SKIPPED', reason: 'unsubscribed' });
  }, 60_000);

  it('darse de baja no apaga la invitación: la siguiente sigue saliendo', async () => {
    const email = `eva-${companyId}@example.com`;
    invited.push(email);
    const response = await fetch(`${apiBase}/team/invites`, {
      method: 'POST',
      headers: { cookie: `at_session=${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email, role: 'member' }),
    });
    expect(response.status).toBe(201);
    const sent = await eventually(async () => {
      const found = (await sends()).find((item) => item.to === email);
      return found && found.status !== 'SENDING' ? found : undefined;
    });
    expect(sent.reason).not.toBe('unsubscribed');
  }, 60_000);

  it('un enlace manipulado (otra persona con una firma vieja): 400, y nadie se da de baja', async () => {
    const secret = await parameter(`/answertrail/${env}/emails/unsubscribe-secret`);
    const [, signature] = signUnsubscribe(companyId, adminId, secret).split('.');
    const someoneElse = Buffer.from(JSON.stringify([companyId, 'u_otra'])).toString('base64url');
    const response = await fetch(
      `${apiBase}/emails/unsubscribe?token=${someoneElse}.${signature}`,
      {
        method: 'POST',
      },
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('no es válido');
  });
});
