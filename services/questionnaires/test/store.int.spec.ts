// Pruebas del almacén contra DynamoDB y S3 de verdad (LocalStack). Cada ejecución crea su propia tabla
// y su propio bucket, y los borra al terminar.
//   LOCALSTACK_URL=http://localhost:4567 npx vitest run services/questionnaires/test/store.int.spec.ts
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

import { questionnaireFile } from '../src/domain/keys';
import type { QuestionnaireRecord } from '../src/domain/types';
import { createQuestionnaireFiles } from '../src/store/files';
import { createQuestionnairesStore } from '../src/store/questionnaires-store';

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
const name = `answertrail-questionnaires-it-${Date.now()}`;
const store = createQuestionnairesStore(doc, name);
const files = createQuestionnaireFiles({ s3, presignS3: s3, bucket: name });

const t0 = Date.parse('2026-12-01T00:00:00Z');
let next = 0;
function aQuestionnaire(overrides: Partial<QuestionnaireRecord> = {}): QuestionnaireRecord {
  next += 1;
  return {
    companyId: 'acme',
    questionnaireId: `q_${ulid(t0 + next * 1000)}`,
    fileName: 'seguridad.xlsx',
    size: 1234,
    format: 'xlsx',
    status: 'PENDING',
    total: 0,
    done: 0,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: `c-${next}`,
    createdAt: new Date(t0 + next * 1000).toISOString(),
    expiresAt: 2_000_000_000,
    ...overrides,
  };
}
const ref = ({ companyId, questionnaireId }: QuestionnaireRecord) => ({
  companyId,
  questionnaireId,
});
const answered = (status: 'ANSWERED' | 'TO_REVIEW' = 'ANSWERED') => ({
  status,
  answer: status === 'ANSWERED' ? 'Sí, con AES-256.' : '',
  citations:
    status === 'ANSWERED'
      ? [{ documentId: `d_${ulid()}`, documentName: 'politica.pdf', page: 3 }]
      : [],
  reason: status === 'TO_REVIEW' ? 'sin evidencia' : undefined,
});
/** Un cuestionario ya en ANSWERING con `total` preguntas guardadas. */
async function answering(total: number) {
  const questionnaire = aQuestionnaire({ status: 'PARSING' });
  await store.createQuestionnaire(questionnaire);
  await store.saveQuestions(
    questionnaire,
    Array.from({ length: total }, (_, i) => ({ row: i + 2, text: `Pregunta ${i + 1}` })),
  );
  // La saga: espera cupo, hay cupo y sus preguntas salen a responderse.
  await store.submitQuestionnaire(ref(questionnaire), total);
  await store.startAnswering(ref(questionnaire));
  await store.releaseQuestions(ref(questionnaire));
  return questionnaire;
}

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

describe('el almacén de questionnaires', () => {
  it('la cabecera: ida y vuelta, y el ítem guarda lo del diseño', async () => {
    const questionnaire = aQuestionnaire();
    await store.createQuestionnaire(questionnaire);

    await expect(store.getQuestionnaire(ref(questionnaire))).resolves.toEqual(questionnaire);
    const { Item } = await doc.send(
      new GetCommand({
        TableName: name,
        Key: { PK: 'COMPANY#acme', SK: `QNR#${questionnaire.questionnaireId}` },
      }),
    );
    expect(Item).toMatchObject({ type: 'questionnaire', status: 'PENDING', total: 0 });
  });

  it('listQuestionnaires: de la más nueva a la más vieja, solo su empresa, con cursor', async () => {
    const old = aQuestionnaire({ companyId: 'lista' });
    const foreign = aQuestionnaire({ companyId: 'otra' });
    const recent = aQuestionnaire({ companyId: 'lista' });
    for (const questionnaire of [old, foreign, recent])
      await store.createQuestionnaire(questionnaire);
    const ids = (page: { items: QuestionnaireRecord[] }) =>
      page.items.map((q) => q.questionnaireId);

    expect(ids(await store.listQuestionnaires('lista'))).toEqual([
      recent.questionnaireId,
      old.questionnaireId,
    ]);
    expect(ids(await store.listQuestionnaires('lista', foreign.questionnaireId))).toEqual([
      old.questionnaireId,
    ]);
  });

  it('saveQuestions y getQuestions: en el orden de la hoja (Q#0001…), y repetirlo no duplica', async () => {
    const questionnaire = aQuestionnaire({ status: 'PARSING' });
    await store.createQuestionnaire(questionnaire);
    const questions = Array.from({ length: 30 }, (_, i) => ({
      row: i + 2,
      text: `Pregunta ${i + 1}`,
    }));

    await store.saveQuestions(questionnaire, questions);
    await store.saveQuestions(questionnaire, questions);

    const saved = await store.getQuestions(questionnaire.questionnaireId);
    expect(saved).toHaveLength(30);
    expect(saved[0]).toMatchObject({
      questionId: '0001',
      row: 2,
      text: 'Pregunta 1',
      status: 'HELD', // retenida hasta que haya cupo (fase 3)
      companyId: 'acme',
      // El relay los pone en el sobre de QuestionReceived sin leer la cabecera.
      correlationId: questionnaire.correlationId,
      uploadedBy: 'u_ana',
    });
    expect(saved.at(-1)).toMatchObject({ questionId: '0030', text: 'Pregunta 30' });
  });

  it('un reintento de S3 que repite saveQuestions no pisa una pregunta ya respondida', async () => {
    const questionnaire = await answering(2);
    await store.recordAnswer(ref(questionnaire), '0001', answered());

    await store.saveQuestions(questionnaire, [
      { row: 2, text: 'Pregunta 1' },
      { row: 3, text: 'Pregunta 2' },
    ]);

    const [first] = await store.getQuestions(questionnaire.questionnaireId);
    expect(first).toMatchObject({ status: 'ANSWERED', answer: 'Sí, con AES-256.' });
  });

  it('removePending: solo borra uno que sigue en PENDING', async () => {
    const waiting = aQuestionnaire();
    const parsing = aQuestionnaire({ status: 'PARSING' });
    for (const questionnaire of [waiting, parsing]) await store.createQuestionnaire(questionnaire);

    await expect(store.removePending(ref(parsing))).resolves.toBe(false);
    await expect(store.removePending(ref(waiting))).resolves.toBe(true);
    await expect(store.removePending(ref(waiting))).resolves.toBe(false);
    await expect(store.getQuestionnaire(ref(waiting))).resolves.toBeUndefined();
    await expect(store.getQuestionnaire(ref(parsing))).resolves.toMatchObject({
      status: 'PARSING',
    });
  });

  it('dos personas corrigen a la vez la misma por revisar: una gana, y toReview baja una sola vez', async () => {
    const questionnaire = await answering(1);
    await store.recordAnswer(ref(questionnaire), '0001', answered('TO_REVIEW'));

    const outcomes = await Promise.all([
      store.reviewQuestion(
        ref(questionnaire),
        '0001',
        'Sí',
        null,
        'u_ana',
        '2026-12-13T12:00:00.000Z',
      ),
      store.reviewQuestion(
        ref(questionnaire),
        '0001',
        'No',
        null,
        'u_beto',
        '2026-12-13T12:00:01.000Z',
      ),
    ]);

    expect(outcomes.map((o) => o.outcome).sort()).toEqual(['changed', 'reviewed']);
    await expect(store.getQuestionnaire(ref(questionnaire))).resolves.toMatchObject({
      toReview: 0,
    });
    const [question] = await store.getQuestions(questionnaire.questionnaireId);
    expect(question).toMatchObject({ status: 'REVIEWED' });
    expect(question?.reason).toBeUndefined();
  });

  it('corregir sobre una versión vieja (alguien la corrigió después): changed, y su respuesta se queda', async () => {
    const questionnaire = await answering(1);
    await store.recordAnswer(ref(questionnaire), '0001', answered('TO_REVIEW'));
    const first = await store.reviewQuestion(
      ref(questionnaire),
      '0001',
      'Sí, MFA obligatorio.',
      null,
      'u_ana',
      '2026-12-13T12:00:00.000Z',
    );
    expect(first.outcome).toBe('reviewed');

    await expect(
      store.reviewQuestion(
        ref(questionnaire),
        '0001',
        'Borrador',
        null,
        'u_beto',
        '2026-12-13T12:05:00.000Z',
      ),
    ).resolves.toEqual({ outcome: 'changed' });
    await expect(
      store.reviewQuestion(
        ref(questionnaire),
        '0001',
        'Sí, siempre.',
        '2026-12-13T12:00:00.000Z',
        'u_beto',
        '2026-12-13T12:06:00.000Z',
      ),
    ).resolves.toMatchObject({ outcome: 'reviewed' });
    const [question] = await store.getQuestions(questionnaire.questionnaireId);
    expect(question).toMatchObject({ answer: 'Sí, siempre.', reviewedBy: 'u_beto' });
  });

  it('corregir: la de otra empresa no se toca, y en uno aprobado tampoco', async () => {
    const questionnaire = await answering(1);
    await store.recordAnswer(ref(questionnaire), '0001', answered('TO_REVIEW'));
    const at = '2026-12-13T12:00:00.000Z';

    await expect(
      store.reviewQuestion(
        { ...ref(questionnaire), companyId: 'beta' },
        '0001',
        'x',
        null,
        'u',
        at,
      ),
    ).resolves.toEqual({ outcome: 'not-found' });
    await doc.send(
      new UpdateCommand({
        TableName: name,
        Key: { PK: 'COMPANY#acme', SK: `QNR#${questionnaire.questionnaireId}` },
        UpdateExpression: 'SET #s = :s',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':s': 'APPROVED' },
      }),
    );
    await expect(
      store.reviewQuestion(ref(questionnaire), '0001', 'x', null, 'u', at),
    ).resolves.toEqual({
      outcome: 'approved',
    });
    const [question] = await store.getQuestions(questionnaire.questionnaireId);
    expect(question).toMatchObject({ status: 'TO_REVIEW' });
  });

  it('aprobar: solo desde READY sin nada por revisar, y una sola vez', async () => {
    const pending = await answering(1);
    await store.recordAnswer(ref(pending), '0001', answered('TO_REVIEW'));
    await store.markReadyIfDone(ref(pending));
    const at = '2026-12-13T12:00:00.000Z';

    await expect(store.approveQuestionnaire(ref(pending), 'u_ana', at)).resolves.toBeUndefined();

    await store.reviewQuestion(ref(pending), '0001', 'Sí', null, 'u_ana', at);
    await expect(store.approveQuestionnaire(ref(pending), 'u_ana', at)).resolves.toMatchObject({
      status: 'APPROVED',
      approvedBy: 'u_ana',
      approvedAt: at,
    });
    await expect(store.approveQuestionnaire(ref(pending), 'u_beto', at)).resolves.toBeUndefined();
  });

  it('la saga: SUBMITTED → NO_QUOTA → SUBMITTED → ANSWERING, y sus preguntas HELD → PENDING una vez', async () => {
    const questionnaire = aQuestionnaire({ status: 'PARSING' });
    await store.createQuestionnaire(questionnaire);
    await store.saveQuestions(questionnaire, [
      { row: 2, text: '¿MFA?' },
      { row: 3, text: '¿Copias?' },
    ]);
    const qref = ref(questionnaire);
    await expect(store.submitQuestionnaire(qref, 2)).resolves.toBe(true);
    // Sin cupo, y vuelta a pedirlo.
    await expect(store.startAnswering(qref)).resolves.toBe(true);
    await expect(store.blockQuestionnaire(qref, 0)).resolves.toBe(false); // ya no espera cupo
    const other = aQuestionnaire({ status: 'PARSING' });
    await store.createQuestionnaire(other);
    await store.submitQuestionnaire(ref(other), 1);
    await expect(store.blockQuestionnaire(ref(other), 7)).resolves.toBe(true);
    await expect(store.getQuestionnaire(ref(other))).resolves.toMatchObject({
      status: 'NO_QUOTA',
      quotaAvailable: 7,
    });
    await expect(store.resubmitQuestionnaire(ref(other))).resolves.toMatchObject({
      status: 'SUBMITTED',
    });
    await expect(store.resubmitQuestionnaire(ref(other))).resolves.toBeUndefined();
    // Soltar: de otra empresa, nada; dos veces, la segunda no suelta ninguna.
    await expect(store.releaseQuestions({ ...qref, companyId: 'otra' })).resolves.toBe(0);
    await expect(store.releaseQuestions(qref)).resolves.toBe(2);
    await expect(store.releaseQuestions(qref)).resolves.toBe(0);
    const questions = await store.getQuestions(qref.questionnaireId, { consistent: true });
    expect(questions.map((q) => q.status)).toEqual(['PENDING', 'PENDING']);
  });

  it('reclamar, empezar y fallar: cada paso solo desde su estado', async () => {
    const questionnaire = aQuestionnaire();
    await store.createQuestionnaire(questionnaire);

    const claimed = await store.claimQuestionnaire(ref(questionnaire));
    expect(claimed).toMatchObject({ status: 'PARSING' });
    expect(claimed?.expiresAt).toBeUndefined();
    await expect(store.submitQuestionnaire(ref(questionnaire), 3)).resolves.toBe(true);
    await expect(store.claimQuestionnaire(ref(questionnaire))).resolves.toBeUndefined();
    await expect(store.failQuestionnaire(ref(questionnaire), 'tarde')).resolves.toBe(false);

    const broken = aQuestionnaire();
    await store.createQuestionnaire(broken);
    await expect(store.failQuestionnaire(ref(broken), 'no tiene preguntas')).resolves.toBe(true);
    await expect(store.getQuestionnaire(ref(broken))).resolves.toMatchObject({
      status: 'FAILED',
      failureReason: 'no tiene preguntas',
    });
  });

  it('recordAnswer: guarda la respuesta y suma; repetida no suma dos veces', async () => {
    const questionnaire = await answering(2);

    await expect(store.recordAnswer(ref(questionnaire), '0001', answered())).resolves.toBe(true);
    await expect(store.recordAnswer(ref(questionnaire), '0001', answered())).resolves.toBe(false);
    await expect(
      store.recordAnswer(ref(questionnaire), '0002', answered('TO_REVIEW')),
    ).resolves.toBe(true);

    await expect(store.getQuestionnaire(ref(questionnaire))).resolves.toMatchObject({
      done: 2,
      toReview: 1,
    });
    const [first, second] = await store.getQuestions(questionnaire.questionnaireId);
    expect(first).toMatchObject({
      status: 'ANSWERED',
      answer: 'Sí, con AES-256.',
      citations: [expect.any(Object)],
    });
    expect(second).toMatchObject({ status: 'TO_REVIEW', reason: 'sin evidencia' });
  });

  it('un resultado con la empresa equivocada no toca nada (la clave de la pregunta no la lleva)', async () => {
    const questionnaire = await answering(1);
    const other = { ...ref(questionnaire), companyId: 'beta' };

    await expect(store.recordAnswer(other, '0001', answered())).resolves.toBe(false);
    await expect(
      store.delayQuestion(other, '0001', 'cuota', '2026-12-13T13:00:00.000Z'),
    ).resolves.toBe(false);

    const [first] = await store.getQuestions(questionnaire.questionnaireId);
    expect(first).toMatchObject({ status: 'PENDING' });
    await expect(store.getQuestionnaire(other)).resolves.toBeUndefined();
  });

  it('una pregunta en espera (WAITING) también se puede responder', async () => {
    const questionnaire = await answering(1);

    await expect(
      store.delayQuestion(ref(questionnaire), '0001', 'cuota', '2026-12-13T13:00:00.000Z'),
    ).resolves.toBe(true);
    // Otra hora de espera (el answerer vuelve a avisar cada hora): la hora nueva.
    await expect(
      store.delayQuestion(ref(questionnaire), '0001', 'cuota', '2026-12-13T14:00:00.000Z'),
    ).resolves.toBe(true);
    const [waiting] = await store.getQuestions(questionnaire.questionnaireId);
    expect(waiting).toMatchObject({ status: 'WAITING', nextAttemptAt: '2026-12-13T14:00:00.000Z' });

    await expect(store.recordAnswer(ref(questionnaire), '0001', answered())).resolves.toBe(true);
    const [question] = await store.getQuestions(questionnaire.questionnaireId);
    expect(question).toMatchObject({ status: 'ANSWERED' });
    // Respondida: ni la hora de la espera ni el motivo de la cuota.
    expect(question?.nextAttemptAt).toBeUndefined();
    expect(question?.reason).toBeUndefined();
  });

  it('dos respuestas a la vez cerrando el cuestionario: solo un markReadyIfDone lo consigue', async () => {
    const questionnaire = await answering(2);
    await expect(store.markReadyIfDone(ref(questionnaire))).resolves.toBe(false); // 0 de 2

    await Promise.all([
      store.recordAnswer(ref(questionnaire), '0001', answered()),
      store.recordAnswer(ref(questionnaire), '0002', answered()),
    ]);
    const ready = await Promise.all([
      store.markReadyIfDone(ref(questionnaire)),
      store.markReadyIfDone(ref(questionnaire)),
    ]);

    expect(ready.filter(Boolean)).toHaveLength(1);
    await expect(store.getQuestionnaire(ref(questionnaire))).resolves.toMatchObject({
      status: 'READY',
      done: 2,
    });
  });

  it('markReadyIfDone no vale mientras sigue en PARSING, aunque done = total', async () => {
    const questionnaire = aQuestionnaire({ status: 'PARSING', total: 0 });
    await store.createQuestionnaire(questionnaire);
    await expect(store.markReadyIfDone(ref(questionnaire))).resolves.toBe(false);
  });

  it('presignUpload de un Excel: sube con su tipo y su tamaño, y readFile lo lee', async () => {
    const key = questionnaireFile({ companyId: 'acme', questionnaireId: 'q_1' }, 'xlsx');
    expect(key).toBe('companies/acme/questionnaires/q_1/original.xlsx');
    const upload = await files.presignUpload(key, 3, 'xlsx');
    const form = new FormData();
    for (const [field, value] of Object.entries(upload.fields)) form.append(field, value);
    form.append('file', new Blob(['abc']));

    expect((await fetch(upload.url, { method: 'POST', body: form })).status).toBe(204);
    await expect(files.readFile(key)).resolves.toEqual(new TextEncoder().encode('abc'));
  });

  it('fase 4: las preguntas guardan el nombre del archivo, y la descarga se apunta (quién y cuándo)', async () => {
    const questionnaire = aQuestionnaire({ status: 'PARSING' });
    await store.createQuestionnaire(questionnaire);
    await store.saveQuestions(questionnaire, [{ row: 2, text: '¿MFA?' }]);
    const [question] = await store.getQuestions(questionnaire.questionnaireId);
    expect(question).toMatchObject({ fileName: questionnaire.fileName });

    await store.markExported(ref(questionnaire), 'key:k_1', '2026-12-13T15:00:00.000Z');
    await expect(store.getQuestionnaire(ref(questionnaire))).resolves.toMatchObject({
      lastExportedAt: '2026-12-13T15:00:00.000Z',
      lastExportedBy: 'key:k_1',
    });
    // De uno que no existe, nada (ni lo crea).
    const ghost = { companyId: 'acme', questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0ZZ' };
    await store.markExported(ghost, 'u_ana', '2026-12-13T15:00:00.000Z');
    await expect(store.getQuestionnaire(ghost)).resolves.toBeUndefined();
  });
});
