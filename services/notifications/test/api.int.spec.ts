// Pruebas de notifications desplegado: el permiso del canal (POST /realtime/auth) y que `live` recibe
// los eventos del bus y los procesa sin llenar su DLQ. Si hay claves de Pusher en SSM, comprueba la
// firma con su secreto; si no, el 503. Las sesiones se firman con la clave privada de SSM.
//   npm run test:int -- notifications        (ver scripts/test-int.sh)
import { createHmac, randomUUID } from 'node:crypto';
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import { CloudWatchLogsClient, FilterLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { GetQueueAttributesCommand, GetQueueUrlCommand, SQSClient } from '@aws-sdk/client-sqs';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { beforeAll, describe, expect, it } from 'vitest';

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
const run = `it-${Date.now()}`;
const ana: Principal = { userId: 'u_it_ana', companyId: `${run}-a`, role: 'member' };
let session: string;

/** Las claves de Pusher de SSM, o null si no las hay. */
async function pusherKeys(): Promise<{ key: string; secret: string } | null> {
  try {
    const { Parameter } = await ssm.send(
      new GetParameterCommand({ Name: `/answertrail/${env}/pusher`, WithDecryption: true }),
    );
    return JSON.parse(Parameter!.Value!) as { key: string; secret: string };
  } catch (error) {
    if (error instanceof Error && error.name === 'ParameterNotFound') return null;
    throw error;
  }
}

const auth = (body: unknown, cookie = `at_session=${session}`) =>
  fetch(`${apiBase}/realtime/auth`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  const { Parameter } = await ssm.send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  session = await createAccessTokenSigner(Parameter!.Value!)(ana);
});

describe('notifications desplegado, de punta a punta', () => {
  it('el canal de su empresa: la firma de Pusher con su secreto (o 503 si no hay claves)', async () => {
    const keys = await pusherKeys();
    const channelName = `private-company-${ana.companyId}`;

    const response = await auth({ socketId: '123.456', channelName });

    if (!keys) {
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'realtime-not-configured' });
      return;
    }
    expect(response.status).toBe(200);
    const signature = createHmac('sha256', keys.secret)
      .update(`123.456:${channelName}`)
      .digest('hex');
    expect(await response.json()).toEqual({ auth: `${keys.key}:${signature}` });
  });

  it('el canal de otra empresa: 403 forbidden-channel', async () => {
    const response = await auth({ socketId: '123.456', channelName: 'private-company-otra' });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'forbidden-channel' });
  });

  it('sin sesión: 401; con un cuerpo que no vale: 400 invalid-body', async () => {
    const body = { socketId: '1.2', channelName: `private-company-${ana.companyId}` };
    expect((await auth(body, '')).status).toBe(401);
    const invalid = await auth({ socketId: 'x', channelName: '' });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'invalid-body' });
  });

  it('live recibe un evento del bus y lo manda (o lo descarta sin claves), sin dejar nada en su DLQ', async () => {
    const eventId = randomUUID();
    // Con claves (en el ensayo, las de soketi), "enviado"; sin ellas, "descartado".
    const expected = (await pusherKeys()) ? 'Aviso en vivo enviado' : 'Aviso en vivo descartado';
    const queueName = `answertrail-notifications-live-${env}`;
    await new EventBridgeClient(aws).send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: `answertrail-${env}`,
            Source: 'answertrail.answering',
            DetailType: 'DocumentIndexed',
            Detail: JSON.stringify({
              eventId,
              occurredAt: new Date().toISOString(),
              companyId: ana.companyId,
              actorId: null,
              correlationId: randomUUID(),
              version: 1,
              data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', chunks: 3 },
            }),
          },
        ],
      }),
    );

    // El log de live lo dice con este eventId.
    const logs = new CloudWatchLogsClient(aws);
    let processed = false;
    for (let i = 0; i < 30 && !processed; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const { events = [] } = await logs
        .send(
          new FilterLogEventsCommand({
            logGroupName: `/aws/lambda/${queueName}`,
            filterPattern: `"${eventId}"`,
          }),
        )
        .catch(() => ({ events: [] }));
      processed = events.some((event) => event.message?.includes(expected));
    }
    expect(processed).toBe(true);

    const sqs = new SQSClient(aws);
    const { QueueUrl } = await sqs.send(new GetQueueUrlCommand({ QueueName: `${queueName}-dlq` }));
    const { Attributes } = await sqs.send(
      new GetQueueAttributesCommand({
        QueueUrl,
        AttributeNames: ['ApproximateNumberOfMessages'],
      }),
    );
    expect(Attributes?.ApproximateNumberOfMessages).toBe('0');
  }, 60_000);
});
