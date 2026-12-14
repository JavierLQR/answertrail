// Pruebas del almacén contra DynamoDB y S3 de verdad (LocalStack). Cada ejecución crea su propia tabla
// y su propio bucket, y los borra al terminar: no depende de Terraform ni deja restos.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/documents/test/store.int.spec.ts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { documentFiles } from '../src/domain/keys';
import type { DocumentRecord } from '../src/domain/types';
import { createDocumentsStore } from '../src/store/documents-store';
import { createDocumentFiles } from '../src/store/files';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const client = new DynamoDBClient(aws);
const doc = DynamoDBDocumentClient.from(client);
const s3 = new S3Client({ ...aws, forcePathStyle: true });
const name = `answertrail-documents-it-${Date.now()}`;
const store = createDocumentsStore(doc, name);
const files = createDocumentFiles({ s3, presignS3: s3, bucket: name });

const t0 = Date.parse('2026-12-01T00:00:00Z');
let next = 0;
/** Un documento nuevo: cada uno más nuevo que el anterior (su ULID lleva la fecha). */
function aDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  next += 1;
  return {
    companyId: 'acme',
    documentId: `d_${ulid(t0 + next * 1000)}`,
    fileName: 'politica.pdf',
    size: 1234,
    status: 'PENDING',
    uploadedBy: 'u_ana',
    correlationId: `c-${next}`,
    createdAt: new Date(t0 + next * 1000).toISOString(),
    expiresAt: 2_000_000_000,
    ...overrides,
  };
}
const ref = ({ companyId, documentId }: DocumentRecord) => ({ companyId, documentId });

beforeAll(async () => {
  await client.send(
    new CreateTableCommand({
      TableName: name,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: 'PK', AttributeType: 'S' },
        { AttributeName: 'SK', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
    }),
  );
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: name });
  await s3.send(new CreateBucketCommand({ Bucket: name }));
});

afterAll(async () => {
  await client.send(new DeleteTableCommand({ TableName: name }));
  const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: name }));
  if (Contents.length > 0) {
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: name,
        Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
      }),
    );
  }
  await s3.send(new DeleteBucketCommand({ Bucket: name }));
});

describe('el almacén de documents', () => {
  it('createDocument y getDocument: ida y vuelta, y el ítem guarda lo del diseño', async () => {
    const document = aDocument();
    await store.createDocument(document);

    await expect(store.getDocument(ref(document))).resolves.toEqual(document);
    const { Item } = await doc.send(
      new GetCommand({
        TableName: name,
        Key: { PK: 'COMPANY#acme', SK: `DOC#${document.documentId}` },
      }),
    );
    const { companyId, documentId, ...data } = document;
    expect(Item).toEqual({
      PK: `COMPANY#${companyId}`,
      SK: `DOC#${documentId}`,
      type: 'document',
      ...data,
    });
  });

  it('listDocuments: de la más nueva a la más vieja, de 25 en 25 y con cursor', async () => {
    const companyId = 'lista';
    const created: DocumentRecord[] = [];
    for (let i = 0; i < 27; i += 1) {
      const document = aDocument({ companyId });
      await store.createDocument(document);
      created.push(document);
    }
    const newestFirst = created.map((d) => d.documentId).reverse();

    const first = await store.listDocuments(companyId);
    expect(first.items.map((d) => d.documentId)).toEqual(newestFirst.slice(0, 25));
    expect(first.nextCursor).toBe(newestFirst[24]);

    const second = await store.listDocuments(companyId, first.nextCursor!);
    expect(second.items.map((d) => d.documentId)).toEqual(newestFirst.slice(25));
    expect(second.nextCursor).toBeNull();
  });

  it('listDocuments con justo 25: nextCursor null', async () => {
    const companyId = 'justo';
    for (let i = 0; i < 25; i += 1) await store.createDocument(aDocument({ companyId }));

    const page = await store.listDocuments(companyId);
    expect(page.items).toHaveLength(25);
    expect(page.nextCursor).toBeNull();
  });

  it('listDocuments solo ve su empresa, aunque el cursor sea un id de otra', async () => {
    // De más viejo a más nuevo: uno de la otra empresa, uno propio y otro de la otra (el cursor).
    const theirsOld = aDocument({ companyId: 'ajena' });
    const mineOld = aDocument({ companyId: 'mia' });
    const theirs = aDocument({ companyId: 'ajena' });
    for (const document of [theirsOld, mineOld, theirs]) await store.createDocument(document);
    const ids = (page: { items: DocumentRecord[] }) => page.items.map((d) => d.documentId);

    expect(ids(await store.listDocuments('mia'))).toEqual([mineOld.documentId]);
    // El id ajeno solo marca dónde empezar dentro de la propia empresa: sale lo propio más viejo
    // que él, y nunca el documento ajeno más viejo.
    expect(ids(await store.listDocuments('mia', theirs.documentId))).toEqual([mineOld.documentId]);
  });

  it('claimDocument: PENDING y EXTRACTING se reclaman (sin expiresAt); INDEXING o borrado no', async () => {
    const document = aDocument();
    await store.createDocument(document);

    const claimed = await store.claimDocument(ref(document));
    expect(claimed).toMatchObject({ status: 'EXTRACTING', correlationId: document.correlationId });
    expect(claimed?.expiresAt).toBeUndefined();
    // Un reintento de S3 encuentra el documento ya en EXTRACTING: también vale.
    await expect(store.claimDocument(ref(document))).resolves.toMatchObject({
      status: 'EXTRACTING',
    });

    await store.finishExtraction(ref(document), 3);
    await expect(store.claimDocument(ref(document))).resolves.toBeUndefined();
    await expect(
      store.claimDocument({ companyId: 'acme', documentId: `d_${ulid()}` }),
    ).resolves.toBeUndefined();
  });

  it('finishExtraction y failExtraction solo desde EXTRACTING', async () => {
    const finished = aDocument({ status: 'EXTRACTING' });
    const failed = aDocument({ status: 'EXTRACTING' });
    await store.createDocument(finished);
    await store.createDocument(failed);

    await expect(store.finishExtraction(ref(finished), 3)).resolves.toBe(true);
    await expect(store.getDocument(ref(finished))).resolves.toMatchObject({
      status: 'INDEXING',
      pages: 3,
    });
    await expect(store.finishExtraction(ref(finished), 3)).resolves.toBe(false);
    await expect(store.failExtraction(ref(finished), 'tarde')).resolves.toBe(false);

    await expect(store.failExtraction(ref(failed), 'no se pudo leer el PDF')).resolves.toBe(true);
    await expect(store.getDocument(ref(failed))).resolves.toMatchObject({
      status: 'FAILED',
      failureReason: 'no se pudo leer el PDF',
    });
  });

  it('markIndexed solo desde INDEXING: pasa a READY con sus trozos', async () => {
    const document = aDocument({ status: 'INDEXING', pages: 3 });
    await store.createDocument(document);

    await expect(store.markIndexed(ref(document), 42)).resolves.toBe(true);
    await expect(store.getDocument(ref(document))).resolves.toMatchObject({
      status: 'READY',
      chunks: 42,
    });
    await expect(store.markIndexed(ref(document), 7)).resolves.toBe(false);
    await expect(store.failIndexing(ref(document), 'tarde')).resolves.toBe(false);
  });

  it('failIndexing solo desde INDEXING: pasa a FAILED con el motivo', async () => {
    const document = aDocument({ status: 'INDEXING', pages: 3 });
    const pending = aDocument();
    await store.createDocument(document);
    await store.createDocument(pending);

    await expect(store.failIndexing(ref(document), 'sin cuota')).resolves.toBe(true);
    await expect(store.getDocument(ref(document))).resolves.toMatchObject({
      status: 'FAILED',
      failureReason: 'sin cuota',
    });
    await expect(store.failIndexing(ref(pending), 'no')).resolves.toBe(false);
  });

  it('un markIndexed o failIndexing tardío sobre un documento borrado no lo resucita', async () => {
    const document = aDocument({ status: 'INDEXING', pages: 3 });
    await store.createDocument(document);
    await store.removeDocument(ref(document), 'u_ana');

    await expect(store.markIndexed(ref(document), 42)).resolves.toBe(false);
    await expect(store.failIndexing(ref(document), 'tarde')).resolves.toBe(false);
    await expect(store.getDocument(ref(document))).resolves.toBeUndefined();
  });

  it('countDocuments cuenta los de la empresa en cualquier estado (y no su ficha de límites)', async () => {
    await store.saveDocumentLimit('cuenta', 50, '2026-12-13T10:00:00.000Z');
    for (const status of ['PENDING', 'READY', 'FAILED'] as const) {
      await store.createDocument(aDocument({ companyId: 'cuenta', status }));
    }
    await store.createDocument(aDocument({ companyId: 'otra' }));
    await expect(store.countDocuments('cuenta')).resolves.toBe(3);
    await expect(store.countDocuments('nadie')).resolves.toBe(0);
  });

  it('el límite: sin PlanChanged, el de free; null es sin límite; uno más viejo no pisa', async () => {
    await expect(store.getDocumentLimit('limites')).resolves.toBe(5);
    await expect(
      store.saveDocumentLimit('limites', null, '2026-12-13T11:00:00.000Z'),
    ).resolves.toBe(true);
    await expect(store.getDocumentLimit('limites')).resolves.toBeNull();
    // El reintento de un cambio anterior llega tarde: no cuenta.
    await expect(store.saveDocumentLimit('limites', 5, '2026-12-13T10:00:00.000Z')).resolves.toBe(
      false,
    );
    await expect(store.getDocumentLimit('limites')).resolves.toBeNull();
    await expect(store.saveDocumentLimit('limites', 50, '2026-12-13T12:00:00.000Z')).resolves.toBe(
      true,
    );
    await expect(store.getDocumentLimit('limites')).resolves.toBe(50);
  });

  it('fase 4: removeDocument apunta quién lo borra justo antes de borrarlo', async () => {
    const writes: string[] = [];
    const recording = new Proxy(doc, {
      get(target, property, receiver) {
        if (property !== 'send') return Reflect.get(target, property, receiver);
        return (command: { constructor: { name: string }; input: unknown }) => {
          writes.push(`${command.constructor.name} ${JSON.stringify(command.input)}`);
          return target.send(command as never);
        };
      },
    });
    const document = aDocument({ status: 'READY' });
    await store.createDocument(document);
    await expect(
      createDocumentsStore(recording, name).removeDocument(ref(document), 'u_beto'),
    ).resolves.toBe(true);
    expect(writes.map((write) => write.split(' ')[0])).toEqual(['UpdateCommand', 'DeleteCommand']);
    expect(writes[0]).toContain('u_beto');
    await expect(store.getDocument(ref(document))).resolves.toBeUndefined();
  });

  it('fase 4: si otro marca el documento justo después, el borrado es el suyo', async () => {
    // Beto marca entre nuestra marca y nuestro borrado: su marca pisa la nuestra.
    const racing = new Proxy(doc, {
      get(target, property, receiver) {
        if (property !== 'send') return Reflect.get(target, property, receiver);
        return async (command: { constructor: { name: string }; input: { Key?: object } }) => {
          const result = await target.send(command as never);
          if (command.constructor.name === 'UpdateCommand') {
            await target.send(
              new UpdateCommand({
                TableName: name,
                Key: command.input.Key as Record<string, unknown>,
                UpdateExpression: 'SET deletedBy = :beto',
                ExpressionAttributeValues: { ':beto': 'u_beto' },
              }),
            );
          }
          return result;
        };
      },
    });
    const document = aDocument({ status: 'READY' });
    await store.createDocument(document);

    await expect(
      createDocumentsStore(racing, name).removeDocument(ref(document), 'u_ana'),
    ).resolves.toBe(false);
    await expect(store.getDocument(ref(document))).resolves.toMatchObject({ deletedBy: 'u_beto' });
  });

  it('removeDocument: true la primera vez, false la segunda', async () => {
    const document = aDocument();
    await store.createDocument(document);

    await expect(store.removeDocument(ref(document), 'u_ana')).resolves.toBe(true);
    await expect(store.removeDocument(ref(document), 'u_ana')).resolves.toBe(false);
    await expect(store.getDocument(ref(document))).resolves.toBeUndefined();
  });

  it('presignUpload: sube con el tamaño declarado; con otro, S3 responde 400 EntityTooLarge', async () => {
    const { original } = documentFiles({ companyId: 'acme', documentId: 'd_1' });
    expect(original).toBe('companies/acme/documents/d_1/original.pdf'); // como dice el diseño
    const upload = await files.presignUpload(original, 3);
    const post = (content: string) => {
      const form = new FormData();
      for (const [field, value] of Object.entries(upload.fields)) form.append(field, value);
      form.append('file', new Blob([content], { type: 'application/pdf' }));
      return fetch(upload.url, { method: 'POST', body: form });
    };

    const tooLarge = await post('abcd');
    expect(tooLarge.status).toBe(400);
    expect(await tooLarge.text()).toContain('EntityTooLarge');
    expect((await post('abc')).status).toBe(204);
    await expect(files.readFile(original)).resolves.toEqual(new TextEncoder().encode('abc'));
    expect(Date.parse(upload.expiresAt)).toBeGreaterThan(Date.now());
  });

  it('writeText, readFile y removeFiles', async () => {
    const { original, text } = documentFiles({ companyId: 'acme', documentId: 'd_2' });
    expect(text).toBe('companies/acme/documents/d_2/text.json');
    await files.writeText(text, { pages: ['uno', '', 'tres'] });

    const saved = new TextDecoder().decode(await files.readFile(text));
    expect(JSON.parse(saved)).toEqual({ pages: ['uno', '', 'tres'] });
    await files.removeFiles([text, original]);
    await expect(files.readFile(text)).rejects.toThrow();
  });
});
