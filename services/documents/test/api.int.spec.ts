// Pruebas de documents desplegado, de punta a punta: el ticket, la subida directa a S3, el extractor
// (S3 lo despierta), el relay (el stream → EventBridge) y el aislamiento entre empresas. No pasan por
// Google: las sesiones se firman aquí con la clave privada de SSM. Al terminar borra lo que creó.
//   npm run test:int -- documents        (ver scripts/test-int.sh)
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import { DocumentList, DocumentView, UploadTicket } from '@answertrail/contracts';
import {
  DeleteRuleCommand,
  EventBridgeClient,
  PutRuleCommand,
  PutTargetsCommand,
  RemoveTargetsCommand,
} from '@aws-sdk/client-eventbridge';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import {
  CreateQueueCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pdfWithPages } from '../src/domain/test-pdfs';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- documents)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const s3 = new S3Client({ ...aws, forcePathStyle: true });
const sqs = new SQSClient(aws);
const eventBridge = new EventBridgeClient(aws);
const bucket = `answertrail-documents-${env}`;

const run = `it-${Date.now()}`;
const ana: Principal = { userId: 'u_it_ana', companyId: `${run}-a`, role: 'admin' };
const beto: Principal = { userId: 'u_it_beto', companyId: `${run}-b`, role: 'admin' };
const sessions = new Map<Principal, string>();
// Lo que esta prueba crea, para borrarlo al final con la propia API.
const created: { user: Principal; id: string }[] = [];
const oldest = new Map<Principal, string>();

let queueUrl: string;
const rule = `${run}-documents`;

async function call(user: Principal, method: string, path: string, body?: unknown) {
  return fetch(`${apiBase}${path}`, {
    method,
    headers: {
      cookie: `at_session=${sessions.get(user)}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Pide el ticket y lo apunta para borrarlo al final. */
async function startUpload(user: Principal, fileName: string, size: number) {
  const response = await call(user, 'POST', '/documents/uploads', { fileName, size });
  expect(response.status).toBe(201);
  const ticket = UploadTicket.parse(await response.json());
  created.push({ user, id: ticket.document.id });
  return ticket;
}

/** Sube el archivo a S3 con el permiso, como haría el navegador. */
function upload({ upload: { url, fields } }: UploadTicket, content: Uint8Array) {
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) form.append(field, value);
  form.append('file', new Blob([content], { type: 'application/pdf' }));
  return fetch(url, { method: 'POST', body: form });
}

async function getDocument(user: Principal, id: string): Promise<DocumentView> {
  const response = await call(user, 'GET', `/documents/${id}`);
  expect(response.status).toBe(200);
  return DocumentView.parse(await response.json());
}

/** Espera (hasta 30 s) a que el documento llegue a un estado. */
async function waitForStatus(user: Principal, id: string, status: DocumentView['status']) {
  for (let i = 0; i < 60; i += 1) {
    const document = await getDocument(user, id);
    if (document.status === status) return document;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`El documento ${id} no llegó a ${status}`);
}

type BusEvent = { 'detail-type': string; detail: { data: { documentId: string } } & object };
const received: BusEvent[] = [];

/** Espera (hasta 30 s) a que llegue a la cola de la prueba un evento de ese tipo y documento. */
async function waitForEvent(type: string, documentId: string): Promise<BusEvent> {
  for (let i = 0; i < 15; i += 1) {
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

beforeAll(async () => {
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  const sign = createAccessTokenSigner(Parameter!.Value!);
  for (const user of [ana, beto]) sessions.set(user, await sign(user));
  // Un documento de cada empresa más viejo que todo lo demás: el test del cursor los necesita para
  // poder fallar (una fuga devolvería el de la otra empresa).
  oldest.set(ana, (await startUpload(ana, 'viejo-de-ana.pdf', 10)).document.id);
  oldest.set(beto, (await startUpload(beto, 'viejo-de-beto.pdf', 10)).document.id);

  // Una cola que recibe los eventos de documents de las dos empresas de la prueba.
  ({ QueueUrl: queueUrl } = (await sqs.send(new CreateQueueCommand({ QueueName: rule }))) as {
    QueueUrl: string;
  });
  const { Attributes } = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['QueueArn'] }),
  );
  await eventBridge.send(
    new PutRuleCommand({
      Name: rule,
      EventBusName: `answertrail-${env}`,
      EventPattern: JSON.stringify({
        source: ['answertrail.documents'],
        detail: { companyId: [ana.companyId, beto.companyId] },
      }),
    }),
  );
  await eventBridge.send(
    new PutTargetsCommand({
      Rule: rule,
      EventBusName: `answertrail-${env}`,
      Targets: [{ Id: 'queue', Arn: Attributes!.QueueArn }],
    }),
  );
});

afterAll(async () => {
  for (const { user, id } of created) await call(user, 'DELETE', `/documents/${id}`);
  await eventBridge.send(
    new RemoveTargetsCommand({ Rule: rule, EventBusName: `answertrail-${env}`, Ids: ['queue'] }),
  );
  await eventBridge.send(new DeleteRuleCommand({ Name: rule, EventBusName: `answertrail-${env}` }));
  await sqs.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
});

describe('documents desplegado, de punta a punta', () => {
  const pages = ['Cifrado AES-256 en reposo', '', 'Copias diarias, 30 días'];
  let extracted: DocumentView;

  it('subir un PDF: ticket 201, POST a S3 204, y el documento llega a INDEXING con 3 páginas', async () => {
    const pdf = await pdfWithPages(pages);
    const ticket = await startUpload(ana, 'politica.pdf', pdf.length);
    expect(ticket.document).toMatchObject({ status: 'PENDING', fileName: 'politica.pdf' });

    expect((await upload(ticket, pdf)).status).toBe(204);
    extracted = await waitForStatus(ana, ticket.document.id, 'INDEXING');
    expect(extracted.pages).toBe(3);

    const { Body } = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: `companies/${ana.companyId}/documents/${extracted.id}/text.json`,
      }),
    );
    expect(JSON.parse(await Body!.transformToString())).toEqual({ pages });
  }, 60_000);

  it('sale DocumentTextExtracted con el sobre y el puntero al texto', async () => {
    const event = await waitForEvent('DocumentTextExtracted', extracted.id);
    expect(event.detail).toEqual({
      eventId: expect.any(String),
      occurredAt: expect.any(String),
      companyId: ana.companyId,
      actorId: ana.userId,
      correlationId: expect.any(String),
      version: 1,
      data: {
        documentId: extracted.id,
        fileName: 'politica.pdf',
        textKey: `companies/${ana.companyId}/documents/${extracted.id}/text.json`,
        pages: 3,
      },
    });
  }, 60_000);

  it('un PDF sin texto: FAILED "sin texto (¿escaneado?)" y sale DocumentFailed', async () => {
    const pdf = await pdfWithPages(['', '']);
    const ticket = await startUpload(ana, 'escaneado.pdf', pdf.length);
    expect((await upload(ticket, pdf)).status).toBe(204);

    const failed = await waitForStatus(ana, ticket.document.id, 'FAILED');
    expect(failed.failureReason).toBe('sin texto (¿escaneado?)');
    const event = await waitForEvent('DocumentFailed', ticket.document.id);
    expect(event.detail).toMatchObject({
      data: { stage: 'extraction', reason: 'sin texto (¿escaneado?)' },
    });
  }, 60_000);

  it('otro tamaño que el declarado: S3 responde 400 y el documento sigue en PENDING', async () => {
    const pdf = await pdfWithPages(['A']);
    const ticket = await startUpload(ana, 'mentira.pdf', pdf.length - 1);

    expect((await upload(ticket, pdf)).status).toBe(400);
    expect(await getDocument(ana, ticket.document.id)).toMatchObject({ status: 'PENDING' });
  });

  it('la empresa B no ve el documento de A: GET 404, DELETE 404, y su lista no lo trae', async () => {
    expect((await call(beto, 'GET', `/documents/${extracted.id}`)).status).toBe(404);
    expect((await call(beto, 'DELETE', `/documents/${extracted.id}`)).status).toBe(404);
    const list = DocumentList.parse(await (await call(beto, 'GET', '/documents')).json());
    expect(list.items.map((d) => d.id)).not.toContain(extracted.id);
    // Y A lo sigue viendo: B no lo borró.
    expect((await getDocument(ana, extracted.id)).status).toBe('INDEXING');
  });

  it('el id de A como cursor de B no le enseña nada de A', async () => {
    const response = await call(beto, 'GET', `/documents?cursor=${extracted.id}`);
    expect(response.status).toBe(200);
    const list = DocumentList.parse(await response.json());
    // Sale lo de B más viejo que el cursor, y nunca el documento viejo de A.
    expect(list.items.map((d) => d.id)).toEqual([oldest.get(beto)]);
  });

  it('borrar: 204, después 404, sin archivos en S3, y sale DocumentDeleted', async () => {
    expect((await call(ana, 'DELETE', `/documents/${extracted.id}`)).status).toBe(204);
    expect((await call(ana, 'GET', `/documents/${extracted.id}`)).status).toBe(404);
    const { KeyCount } = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `companies/${ana.companyId}/documents/${extracted.id}/`,
      }),
    );
    expect(KeyCount).toBe(0);
    const event = await waitForEvent('DocumentDeleted', extracted.id);
    // Quién lo borró (fase 4: la API lo apunta antes de borrar) y su nombre.
    expect(event.detail).toMatchObject({
      actorId: ana.userId,
      data: { documentId: extracted.id, fileName: expect.any(String) },
    });
  }, 60_000);

  it('body no válido: 400 invalid-body (nombre .png, size 0, más de 20 MB)', async () => {
    for (const body of [
      { fileName: 'foto.png', size: 10 },
      { fileName: 'a.pdf', size: 0 },
      { fileName: 'a.pdf', size: 20 * 1024 * 1024 + 1 },
    ]) {
      const response = await call(ana, 'POST', '/documents/uploads', body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'invalid-body' });
    }
  });

  it('un id mal formado: 400 invalid-id', async () => {
    const response = await call(ana, 'GET', '/documents/no-es-un-id');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'invalid-id' });
  });
});
