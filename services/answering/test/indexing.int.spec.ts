// Pruebas del indexado desplegado, de punta a punta: un PDF que se sube por la API de documents pasa
// por el extractor, el relay, el bus, la cola del indexer, answering y documents/indexed.
// - Sin las claves de la IA en SSM (lo normal en el ensayo): el documento acaba en FAILED con el
//   motivo, y sale DocumentFailed de la etapa indexing. Así se prueba la tubería entera sin Gemini.
// - Con las claves (GEMINI_API_KEY y PINECONE_API_KEY en .env, y scripts/secrets.sh): llega a READY.
//   npm run test:int -- answering        (ver scripts/test-int.sh)
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import { DocumentView, UploadTicket } from '@answertrail/contracts';
import {
  DeleteRuleCommand,
  EventBridgeClient,
  PutRuleCommand,
  PutTargetsCommand,
  RemoveTargetsCommand,
} from '@aws-sdk/client-eventbridge';
import {
  CreateQueueCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { Pinecone } from '@pinecone-database/pinecone';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- answering)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const ssm = new SSMClient(aws);
const sqs = new SQSClient(aws);
const eventBridge = new EventBridgeClient(aws);
const bus = `answertrail-${env}`;

const run = `it-${Date.now()}`;
const ana: Principal = { userId: 'u_it_ana', companyId: `${run}-ai`, role: 'admin' };
let session: string;
const created: string[] = [];
let queueUrl: string;
const rule = `${run}-answering`;
let aiConfigured = false;

/** Un parámetro de SSM, o undefined si no existe. */
async function parameter(name: string): Promise<string | undefined> {
  try {
    const { Parameter } = await ssm.send(
      new GetParameterCommand({ Name: name, WithDecryption: true }),
    );
    return Parameter?.Value;
  } catch {
    return undefined;
  }
}
// La clave de Pinecone sale del mismo sitio que la usa el indexer desplegado: SSM.
let pineconeKey: string | undefined;

async function call(method: string, path: string, body?: unknown) {
  return fetch(`${apiBase}${path}`, {
    method,
    headers: {
      cookie: `at_session=${session}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Sube un PDF de 3 páginas como lo haría la web y devuelve su id. */
async function uploadPdf(): Promise<string> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of ['Cifrado AES-256 en reposo', 'Copias diarias', 'MFA obligatorio']) {
    pdf.addPage([400, 300]).drawText(text, { x: 20, y: 250, size: 12, font });
  }
  const bytes = await pdf.save();
  const response = await call('POST', '/documents/uploads', {
    fileName: 'politica.pdf',
    size: bytes.length,
  });
  const ticket = UploadTicket.parse(await response.json());
  created.push(ticket.document.id);
  const form = new FormData();
  for (const [field, value] of Object.entries(ticket.upload.fields)) form.append(field, value);
  form.append('file', new Blob([bytes], { type: 'application/pdf' }));
  expect((await fetch(ticket.upload.url, { method: 'POST', body: form })).status).toBe(204);
  return ticket.document.id;
}

/** Espera (hasta 60 s) a que el documento llegue a un estado. */
async function waitForStatus(id: string, status: DocumentView['status']) {
  for (let i = 0; i < 120; i += 1) {
    const document = DocumentView.parse(await (await call('GET', `/documents/${id}`)).json());
    if (document.status === status) return document;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`El documento ${id} no llegó a ${status}`);
}

type BusEvent = { 'detail-type': string; detail: { data: { documentId: string } } & object };
const received: BusEvent[] = [];
async function waitForEvent(type: string, documentId: string): Promise<BusEvent> {
  for (let i = 0; i < 20; i += 1) {
    const found = received.find(
      (event) => event['detail-type'] === type && event.detail.data.documentId === documentId,
    );
    if (found) return found;
    const { Messages = [] } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 2,
      }),
    );
    received.push(...Messages.map((message) => JSON.parse(message.Body!) as BusEvent));
  }
  throw new Error(`No llegó ${type} de ${documentId}`);
}

/** Lo que queda en la cola del indexer (visible o en proceso). */
async function indexerBacklog(): Promise<number> {
  const { QueueUrl } = await sqs.send(
    new GetQueueUrlCommand({ QueueName: `answertrail-answering-indexer-${env}-queue` }),
  );
  const { Attributes = {} } = await sqs.send(
    new GetQueueAttributesCommand({
      QueueUrl,
      AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
    }),
  );
  return (
    Number(Attributes.ApproximateNumberOfMessages) +
    Number(Attributes.ApproximateNumberOfMessagesNotVisible)
  );
}

beforeAll(async () => {
  const { Parameter } = await ssm.send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  session = await createAccessTokenSigner(Parameter!.Value!)(ana);
  pineconeKey = await parameter(`/answertrail/${env}/pinecone/api-key`);
  aiConfigured =
    pineconeKey !== undefined &&
    (await parameter(`/answertrail/${env}/gemini/api-key`)) !== undefined;

  ({ QueueUrl: queueUrl } = (await sqs.send(new CreateQueueCommand({ QueueName: rule }))) as {
    QueueUrl: string;
  });
  const { Attributes } = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['QueueArn'] }),
  );
  await eventBridge.send(
    new PutRuleCommand({
      Name: rule,
      EventBusName: bus,
      EventPattern: JSON.stringify({
        source: ['answertrail.documents', 'answertrail.answering'],
        detail: { companyId: [ana.companyId] },
      }),
    }),
  );
  await eventBridge.send(
    new PutTargetsCommand({
      Rule: rule,
      EventBusName: bus,
      Targets: [{ Id: 'queue', Arn: Attributes!.QueueArn }],
    }),
  );
});

afterAll(async () => {
  for (const id of created) await call('DELETE', `/documents/${id}`);
  await eventBridge.send(
    new RemoveTargetsCommand({ Rule: rule, EventBusName: bus, Ids: ['queue'] }),
  );
  await eventBridge.send(new DeleteRuleCommand({ Name: rule, EventBusName: bus }));
  await sqs.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
});

describe('el indexado desplegado', () => {
  it('sin claves de IA: el PDF acaba en FAILED con el motivo, y sale DocumentFailed (indexing)', async (context) => {
    if (aiConfigured) context.skip(); // con claves, el documento llega a READY (test de abajo)
    const id = await uploadPdf();

    const failed = await waitForStatus(id, 'FAILED');
    expect(failed.failureReason).toBe(
      'la IA no está configurada (faltan las claves de Gemini o de Pinecone)',
    );
    const event = await waitForEvent('DocumentFailed', id);
    expect(event.detail).toMatchObject({ data: { stage: 'indexing' } });
    await waitForEvent('DocumentIndexFailed', id);
  }, 90_000);

  it('un DocumentDeleted llega al indexer y se procesa sin fallar, aunque no haya vectores', async () => {
    const id = await uploadPdf();
    await waitForStatus(id, aiConfigured ? 'READY' : 'FAILED');

    expect((await call('DELETE', `/documents/${id}`)).status).toBe(204);
    await waitForEvent('DocumentDeleted', id);
    // El indexer lo recibe y lo da por bueno: su cola se vacía (un fallo lo dejaría reintentando).
    for (let i = 0; i < 30 && (await indexerBacklog()) > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    expect(await indexerBacklog()).toBe(0);
  }, 120_000);

  it('con IA real: el PDF llega a READY con sus trozos, y borrarlo deja su prefijo vacío', async (context) => {
    if (!aiConfigured) context.skip(); // necesita GEMINI_API_KEY y PINECONE_API_KEY en .env
    const id = await uploadPdf();

    const ready = await waitForStatus(id, 'READY');
    expect(ready.pages).toBe(3);
    await waitForEvent('DocumentIndexed', id);

    expect((await call('DELETE', `/documents/${id}`)).status).toBe(204);
    const pinecone = new Pinecone({ apiKey: pineconeKey! });
    const vectors = pinecone.index(`answertrail-${env}`).namespace(ana.companyId);
    for (let i = 0; i < 30; i += 1) {
      const page = await vectors.listPaginated({ prefix: `${id}#` });
      if ((page.vectors ?? []).length === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw new Error('Los vectores del documento borrado siguen en Pinecone');
  }, 180_000);
});
