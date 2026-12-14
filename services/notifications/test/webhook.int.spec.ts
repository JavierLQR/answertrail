// El webhook desplegado, de punta a punta. Un receptor de prueba (una Lambda con Function URL que
// crea esta prueba) anota en una cola lo que le llega; la prueba publica QuestionnaireApproved en el
// bus y comprueba la firma, la rotación, los reintentos, el registro de entregas y que nunca se
// avisa a una dirección privada. El receptor solo lo llama el sender, desde dentro de LocalStack.
//   npm run test:int -- notifications        (ver scripts/test-int.sh)
import { createHmac, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import { type WebhookDelivery, WebhookDeliveries, WebhookSaved } from '@answertrail/contracts';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import {
  CreateFunctionCommand,
  CreateFunctionUrlConfigCommand,
  DeleteFunctionCommand,
  LambdaClient,
  waitUntilFunctionActiveV2,
} from '@aws-sdk/client-lambda';
import {
  CreateQueueCommand,
  DeleteMessageCommand,
  DeleteQueueCommand,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- notifications)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const ssm = new SSMClient(aws);
const sqs = new SQSClient(aws);
const lambda = new LambdaClient(aws);
const run = `it-${Date.now()}`;
const admin: Principal = { userId: 'u_it_admin', companyId: `${run}-wh`, role: 'admin' };
const sessions = new Map<string, string>();
const inbox = `${run}-inbox`;
let inboxUrl: string;
const receivers = { ok: `${run}-ok`, down: `${run}-down` };
const urls = { ok: '', down: '' };

// El receptor: apunta cabeceras y cuerpo en la cola y responde STATUS. La URL de la cola se pide
// desde dentro (la que ve la prueba lleva el puerto de fuera).
const RECEIVER = `
import { GetQueueUrlCommand, SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
const sqs = new SQSClient({});
export const handler = async (event) => {
  const { QueueUrl } = await sqs.send(new GetQueueUrlCommand({ QueueName: process.env.INBOX }));
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body;
  await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: JSON.stringify({ headers: event.headers, body }) }));
  return { statusCode: Number(process.env.STATUS) };
};
`;

/** Un .zip con un solo archivo, sin comprimir (STORE): lo justo para el código de una Lambda. */
function zipOne(name: string, content: string): Buffer {
  const data = Buffer.from(content);
  const fileName = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x21, 12); // fecha: 1980-01-01
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x21, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(local.length + fileName.length + data.length, 16);
  return Buffer.concat([local, fileName, data, central, fileName, end]);
}

async function createReceiver(name: string, status: number): Promise<string> {
  await lambda.send(
    new CreateFunctionCommand({
      FunctionName: name,
      Runtime: 'nodejs24.x',
      Role: 'arn:aws:iam::000000000000:role/receptor-de-prueba',
      Handler: 'index.handler',
      Code: { ZipFile: zipOne('index.mjs', RECEIVER) },
      Environment: { Variables: { INBOX: inbox, STATUS: String(status) } },
      Timeout: 10,
    }),
  );
  await waitUntilFunctionActiveV2({ client: lambda, maxWaitTime: 60 }, { FunctionName: name });
  const { FunctionUrl } = await lambda.send(
    new CreateFunctionUrlConfigCommand({ FunctionName: name, AuthType: 'NONE' }),
  );
  return FunctionUrl!;
}

function call(method: string, path: string, options: { as?: string; body?: unknown } = {}) {
  return fetch(`${apiBase}${path}`, {
    method,
    headers: {
      cookie: `at_session=${sessions.get(options.as ?? 'admin')}`,
      ...(options.body !== undefined && { 'content-type': 'application/json' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function saveWebhook(url: string): Promise<WebhookSaved> {
  const response = await call('PUT', '/webhook', { body: { url } });
  expect(response.status).toBe(200);
  // Puede llevar el secreto: ningún proxy ni navegador lo guarda.
  expect(response.headers.get('cache-control')).toBe('no-store');
  return WebhookSaved.parse(await response.json());
}

/** Publica un QuestionnaireApproved de la empresa de la prueba, como el relay de questionnaires. */
async function approve(): Promise<string> {
  const eventId = randomUUID();
  await new EventBridgeClient(aws).send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: `answertrail-${env}`,
          Source: 'answertrail.questionnaires',
          DetailType: 'QuestionnaireApproved',
          Detail: JSON.stringify({
            eventId,
            occurredAt: new Date().toISOString(),
            companyId: admin.companyId,
            actorId: admin.userId,
            correlationId: randomUUID(),
            version: 1,
            data: { questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW' },
          }),
        },
      ],
    }),
  );
  return eventId;
}

type Received = { headers: Record<string, string>; body: string };
const seen: Received[] = [];

/** Lo que recibió el receptor con este webhook-id (espera hasta `seconds`). */
async function receivedFor(webhookId: string, seconds = 30): Promise<Received[]> {
  for (let i = 0; i < seconds; i += 1) {
    const { Messages = [] } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: inboxUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 1,
      }),
    );
    for (const message of Messages) {
      seen.push(JSON.parse(message.Body!) as Received);
      await sqs.send(
        new DeleteMessageCommand({ QueueUrl: inboxUrl, ReceiptHandle: message.ReceiptHandle }),
      );
    }
    const mine = seen.filter((r) => r.headers['webhook-id'] === webhookId);
    if (mine.length > 0) return mine;
  }
  return [];
}

/** Las entregas apuntadas de este webhook-id, cuando cumplan `done` (espera hasta `seconds`). */
async function deliveriesOf(
  webhookId: string,
  done: (found: WebhookDelivery[]) => boolean,
  seconds = 30,
): Promise<WebhookDelivery[]> {
  let found: WebhookDelivery[] = [];
  for (let i = 0; i < seconds && !done(found); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const { items } = WebhookDeliveries.parse(
      await (await call('GET', '/webhook/deliveries')).json(),
    );
    found = items.filter((item) => item.webhookId === webhookId);
  }
  return found;
}

/** Lo que haría el receptor: ¿alguna firma "v1,…" de la cabecera es la de este secreto? */
function signedWith(secret: string, { headers, body }: Received): boolean {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const content = `${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`;
  const expected = `v1,${createHmac('sha256', key).update(content).digest('base64')}`;
  return (headers['webhook-signature'] ?? '').split(' ').includes(expected);
}

beforeAll(async () => {
  const { Parameter } = await ssm.send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  const sign = createAccessTokenSigner(Parameter!.Value!);
  sessions.set('admin', await sign(admin));
  sessions.set('member', await sign({ ...admin, userId: 'u_it_member', role: 'member' }));
  ({ QueueUrl: inboxUrl } = (await sqs.send(new CreateQueueCommand({ QueueName: inbox }))) as {
    QueueUrl: string;
  });
  [urls.ok, urls.down] = await Promise.all([
    createReceiver(receivers.ok, 200),
    createReceiver(receivers.down, 500),
  ]);
}, 120_000);

afterAll(async () => {
  // Sin webhook, un reintento que quedara en la cola se da por atendido.
  await call('DELETE', '/webhook');
  await Promise.all(
    Object.values(receivers).map((name) =>
      lambda.send(new DeleteFunctionCommand({ FunctionName: name })),
    ),
  );
  await sqs.send(new DeleteQueueCommand({ QueueUrl: inboxUrl }));
});

describe('el webhook desplegado, de punta a punta', () => {
  let secret: string;

  it('PUT /webhook: la primera vez da el secreto; a una dirección privada, 422', async () => {
    for (const url of ['https://169.254.169.254/latest/meta-data', 'https://localhost/hook']) {
      const response = await call('PUT', '/webhook', { body: { url } });
      expect(response.status, url).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'invalid-webhook-url' });
    }
    const saved = await saveWebhook(urls.ok);
    expect(saved.secret).toMatch(/^whsec_[A-Za-z0-9+/]{32}$/);
    secret = saved.secret!;
    const current = await (await call('GET', '/webhook')).json();
    expect(current).toMatchObject({
      webhook: { url: urls.ok, secretPrefix: `${secret.slice(0, 10)}…` },
    });
    expect(JSON.stringify(current)).not.toContain(secret);
  });

  it('un member no toca el webhook: 403', async () => {
    for (const [method, path] of [
      ['GET', '/webhook'],
      ['GET', '/webhook/deliveries'],
      ['DELETE', '/webhook'],
      ['POST', '/webhook/secret'],
    ] as const) {
      expect((await call(method, path, { as: 'member' })).status, `${method} ${path}`).toBe(403);
    }
  });

  it('aprobado: el receptor recibe el aviso firmado (Standard Webhooks) y la entrega queda apuntada', async () => {
    const eventId = await approve();
    const [request] = await receivedFor(eventId);
    expect(request).toBeDefined();
    expect(signedWith(secret, request!)).toBe(true);
    const age = Math.abs(Date.now() / 1000 - Number(request!.headers['webhook-timestamp']));
    expect(age).toBeLessThan(300);
    expect(request!.headers['webhook-event']).toBe('QuestionnaireApproved');
    expect(JSON.parse(request!.body)).toEqual({
      type: 'QuestionnaireApproved',
      id: eventId,
      occurredAt: expect.any(String),
      data: { questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW' },
    });
    const [delivery] = await deliveriesOf(eventId, (found) => found.length > 0);
    expect(delivery).toMatchObject({ attempt: 1, status: 200, error: null, url: urls.ok });
  }, 60_000);

  it('rotar el secreto: el siguiente aviso lleva las dos firmas, y vale cada una', async () => {
    const response = await call('POST', '/webhook/secret');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const rotated = WebhookSaved.parse(await response.json());
    expect(rotated.webhook.previousSecretExpiresAt).not.toBeNull();
    const eventId = await approve();
    const [request] = await receivedFor(eventId);
    expect(request!.headers['webhook-signature']?.split(' ')).toHaveLength(2);
    expect(signedWith(rotated.secret!, request!)).toBe(true);
    expect(signedWith(secret, request!)).toBe(true);
    secret = rotated.secret!;
  }, 60_000);

  it('un receptor que falla: se apunta el 500 y se reintenta a los 30 s, con la URL de entonces', async () => {
    await saveWebhook(urls.down);
    const eventId = await approve();
    const first = await deliveriesOf(eventId, (found) => found.length > 0);
    expect(first).toEqual([expect.objectContaining({ attempt: 1, status: 500, url: urls.down })]);

    // Arreglado el receptor antes del segundo intento: el reintento ya va a la URL nueva.
    await saveWebhook(urls.ok);
    const both = await deliveriesOf(eventId, (found) => found.length > 1, 60);
    expect(both.map(({ attempt, status }) => [attempt, status])).toEqual([
      [2, 200],
      [1, 500],
    ]);
    const requests = await receivedFor(eventId);
    expect(requests.every((request) => signedWith(secret, request))).toBe(true);
  }, 120_000);

  it('una URL que lleva a una dirección privada nunca recibe el aviso: blocked-address', async () => {
    // Como si su DNS cambiara después de guardarla: se escribe directa en SSM, sin pasar por la API.
    await ssm.send(
      new PutParameterCommand({
        Name: `/answertrail/${env}/webhooks/${admin.companyId}`,
        Type: 'SecureString',
        Overwrite: true,
        Value: JSON.stringify({
          url: 'http://10.255.255.1/hook',
          secrets: [{ value: secret, createdAt: new Date().toISOString() }],
        }),
      }),
    );
    const eventId = await approve();
    const [delivery] = await deliveriesOf(eventId, (found) => found.length > 0);
    expect(delivery).toMatchObject({ attempt: 1, status: null, error: 'blocked-address' });
  }, 60_000);
});
