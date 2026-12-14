// Pruebas de questionnaires desplegado, de punta a punta: el ticket, la subida directa a S3, el parser
// (S3 lo despierta), el relay, el answerer de answering y results, y el aislamiento entre empresas.
// Sin documentos de las empresas de la prueba (ni, quizá, las claves de la IA), todas las preguntas
// acaban por revisar con su motivo: lo que se prueba aquí es el flujo, no la IA. No pasan por Google:
// las sesiones se firman con la clave privada de SSM. Los cuestionarios no se borran (el DELETE solo
// vale mientras esperan su archivo): son de empresas de usar y tirar (it-<hora>-a y -b).
//   npm run test:int -- questionnaires        (ver scripts/test-int.sh)
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import {
  CreatedApiKey,
  ExportTicket,
  QuestionnaireDetail,
  QuestionnaireList,
  type QuestionnaireStatus,
  QuestionnaireUploadTicket,
  QuestionnaireView,
  QuestionView,
  TokenResponse,
} from '@answertrail/contracts';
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
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { execFileSync } from 'node:child_process';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { csvWith, xlsxWith } from '../src/domain/test-files';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- questionnaires)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const sqs = new SQSClient(aws);
const eventBridge = new EventBridgeClient(aws);
const bus = `answertrail-${env}`;

const run = `it-${Date.now()}`;
// Sus userId de verdad los da el alta de su empresa (beforeAll).
const ana: Principal = { userId: '', companyId: `${run}-a`, role: 'admin' };
const beto: Principal = { userId: '', companyId: `${run}-b`, role: 'admin' };
const sessions = new Map<Principal, string>();

let queueUrl: string;
const rule = `${run}-questionnaires`;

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

/** Pide el ticket y sube el archivo a S3 con el permiso, como haría el navegador. */
async function uploadQuestionnaire(user: Principal, fileName: string, content: Uint8Array) {
  const response = await call(user, 'POST', '/questionnaires/uploads', {
    fileName,
    size: content.length,
  });
  expect(response.status).toBe(201);
  const ticket = QuestionnaireUploadTicket.parse(await response.json());
  const form = new FormData();
  for (const [field, value] of Object.entries(ticket.upload.fields)) form.append(field, value);
  form.append('file', new Blob([content]));
  expect((await fetch(ticket.upload.url, { method: 'POST', body: form })).status).toBe(204);
  return ticket.questionnaire;
}

async function getQuestionnaire(user: Principal, id: string): Promise<QuestionnaireDetail> {
  const response = await call(user, 'GET', `/questionnaires/${id}`);
  expect(response.status).toBe(200);
  return QuestionnaireDetail.parse(await response.json());
}

/** Espera (hasta 2 minutos: hay varias Lambdas en frío por medio) a que llegue a un estado. */
async function waitForStatus(user: Principal, id: string, status: QuestionnaireStatus) {
  for (let i = 0; i < 120; i += 1) {
    const detail = await getQuestionnaire(user, id);
    if (detail.questionnaire.status === status) return detail;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`El cuestionario ${id} no llegó a ${status}`);
}

type BusEvent = {
  'detail-type': string;
  detail: {
    companyId: string;
    correlationId: string;
    data: { questionnaireId: string } & Record<string, unknown>;
  };
};
const received: BusEvent[] = [];

/** Los eventos de ese tipo y cuestionario que llegaron a la cola de la prueba (espera a `count`). */
async function eventsOf(type: string, questionnaireId: string, count = 1): Promise<BusEvent[]> {
  const matching = () =>
    received.filter(
      (event) =>
        event['detail-type'] === type && event.detail.data.questionnaireId === questionnaireId,
    );
  for (let i = 0; i < 15 && matching().length < count; i += 1) {
    const { Messages = [] } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 2,
      }),
    );
    received.push(...Messages.map((message) => JSON.parse(message.Body!) as BusEvent));
  }
  return matching();
}

beforeAll(async () => {
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  const sign = createAccessTokenSigner(Parameter!.Value!);
  // Las dos empresas existen de verdad en accounts, con su admin (la API de llaves comprueba que
  // quien crea una llave sigue siendo admin): se dan de alta con su script, como una empresa real.
  for (const user of [ana, beto]) {
    const userId = execFileSync(
      'npm',
      [
        'run',
        '-s',
        'create-company',
        '-w',
        'services/accounts',
        '--',
        user.companyId,
        'Prueba',
        `${user.companyId}@example.com`,
        'Admin',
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
    user.userId = userId;
    sessions.set(user, await sign(user));
  }

  // Una cola que recibe los eventos de questionnaires de las dos empresas de la prueba.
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
        source: ['answertrail.questionnaires'],
        detail: { companyId: [ana.companyId, beto.companyId] },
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
  await eventBridge.send(
    new RemoveTargetsCommand({ Rule: rule, EventBusName: bus, Ids: ['queue'] }),
  );
  await eventBridge.send(new DeleteRuleCommand({ Name: rule, EventBusName: bus }));
  await sqs.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
});

/**
 * Una llave de API de verdad para `user` (creada por la API de accounts) y su JWT `system`. Al
 * terminar, `revoke` la borra.
 */
async function systemFor(user: Principal) {
  const created = await call(user, 'POST', '/keys', { name: 'ERP de prueba' });
  expect(created.status).toBe(201);
  const key = CreatedApiKey.parse(await created.json());
  const exchanged = await fetch(`${apiBase}/auth/token`, {
    method: 'POST',
    headers: { 'x-api-key': key.secret },
  });
  const { accessToken } = TokenResponse.parse(await exchanged.json());
  return {
    call: (method: string, path: string, body?: unknown) =>
      fetch(`${apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    revoke: () => call(user, 'DELETE', `/keys/${key.keyId}`),
  };
}

describe('questionnaires desplegado, de punta a punta', () => {
  let ready: QuestionnaireDetail;
  /** Uno listo pero sin aprobar (el CSV, con preguntas por revisar). */
  let notApproved: string;

  it('un Excel de 3 preguntas: se leen, se responden (por revisar, con su motivo) y queda READY', async () => {
    const file = await xlsxWith([
      ['Pregunta'],
      ['¿Usáis MFA?'],
      ['¿Hacéis copias?'],
      ['¿Ciframos?'],
    ]);
    const questionnaire = await uploadQuestionnaire(ana, 'seguridad.xlsx', file);
    expect(questionnaire).toMatchObject({ status: 'PENDING', format: 'xlsx' });

    ready = await waitForStatus(ana, questionnaire.id, 'READY');

    expect(ready.questionnaire).toMatchObject({ total: 3, done: 3, toReview: 3 });
    expect(ready.questions.map(({ id, row, text, status }) => [id, row, text, status])).toEqual([
      ['0001', 2, '¿Usáis MFA?', 'TO_REVIEW'],
      ['0002', 3, '¿Hacéis copias?', 'TO_REVIEW'],
      ['0003', 4, '¿Ciframos?', 'TO_REVIEW'],
    ]);
    // Sin la IA configurada, o sin documentos de esta empresa: el motivo lo dice.
    for (const question of ready.questions) expect(question.reason).toBeTruthy();
  }, 150_000);

  it('salen QuestionnaireParsed (3), un QuestionReceived por pregunta y QuestionnaireReady', async () => {
    const id = ready.questionnaire.id;
    const [parsed] = await eventsOf('QuestionnaireParsed', id);
    expect(parsed!.detail).toMatchObject({
      companyId: ana.companyId,
      actorId: ana.userId,
      data: { questionnaireId: id, total: 3 },
    });
    const questions = await eventsOf('QuestionReceived', id, 3);
    expect(questions.map((event) => event.detail.data.questionId).sort()).toEqual([
      '0001',
      '0002',
      '0003',
    ]);
    // El mismo correlationId de punta a punta: el de la subida.
    const correlationIds = [parsed!, ...questions].map((event) => event.detail.correlationId);
    expect(new Set(correlationIds).size).toBe(1);
    const [done] = await eventsOf('QuestionnaireReady', id);
    expect(done!.detail.data).toEqual({
      questionnaireId: id,
      answered: 0,
      toReview: 3,
      fileName: 'seguridad.xlsx', // para el historial (fase 4)
    });
  }, 60_000);

  it('corregir las tres por revisar: REVIEWED con la respuesta y quién, y toReview baja a 0', async () => {
    const id = ready.questionnaire.id;
    for (const [questionId, answer] of [
      ['0001', 'Sí, con MFA en todas las cuentas.'],
      ['0002', 'Sí, diarias, con 30 días de retención.'],
      ['0003', 'Sí, AES-256 en reposo.'],
    ] as const) {
      const response = await call(ana, 'PATCH', `/questionnaires/${id}/questions/${questionId}`, {
        answer,
        basedOn: null, // nadie la había revisado
      });
      expect(response.status).toBe(200);
      expect(QuestionView.parse(await response.json())).toMatchObject({
        id: questionId,
        status: 'REVIEWED',
        answer,
        reviewedBy: ana.userId,
      });
    }
    const detail = await getQuestionnaire(ana, id);
    expect(detail.questionnaire).toMatchObject({ status: 'READY', toReview: 0 });
  });

  it('aprobar: APPROVED, y sale QuestionnaireApproved con quien lo aprobó', async () => {
    const id = ready.questionnaire.id;

    const response = await call(ana, 'POST', `/questionnaires/${id}/approve`);

    expect(response.status).toBe(200);
    expect(QuestionnaireView.parse(await response.json())).toMatchObject({
      status: 'APPROVED',
      approvedBy: ana.userId,
    });
    const [approved] = await eventsOf('QuestionnaireApproved', id);
    expect(approved!.detail).toMatchObject({ actorId: ana.userId, data: { questionnaireId: id } });
    // Aprobado, ya no se corrige.
    const late = await call(ana, 'PATCH', `/questionnaires/${id}/questions/0001`, {
      answer: 'x',
      basedOn: null,
    });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ code: 'questionnaire-approved' });
  }, 60_000);

  it('exportar: un Excel con Respuesta, Evidencia y Estado en la fila de cada pregunta', async () => {
    const response = await call(ana, 'POST', `/questionnaires/${ready.questionnaire.id}/export`);
    expect(response.status).toBe(200);
    const { url } = ExportTicket.parse(await response.json());

    const download = await fetch(url);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain('seguridad-respondido.xlsx');
    const workbook = new ExcelJS.Workbook();
    type XlsxInput = Parameters<typeof workbook.xlsx.load>[0];
    await workbook.xlsx.load(Buffer.from(await download.arrayBuffer()) as unknown as XlsxInput);
    const row = (n: number) => (workbook.worksheets[0]!.getRow(n).values as unknown[]).slice(1);
    expect(row(1)).toEqual(['Pregunta', 'Respuesta', 'Evidencia', 'Estado']);
    expect(row(2)).toEqual(['¿Usáis MFA?', 'Sí, con MFA en todas las cuentas.', '', 'Revisada']);
  });

  it('otra empresa no corrige, ni aprueba, ni exporta: 404 en todo', async () => {
    const id = ready.questionnaire.id;
    for (const [method, path, body] of [
      ['PATCH', `/questionnaires/${id}/questions/0001`, { answer: 'x', basedOn: null }],
      ['POST', `/questionnaires/${id}/approve`, undefined],
      ['POST', `/questionnaires/${id}/export`, undefined],
    ] as const) {
      expect((await call(beto, method, path, body)).status).toBe(404);
    }
  });

  it('una respuesta vacía: 400 invalid-body', async () => {
    const response = await call(
      ana,
      'PATCH',
      `/questionnaires/${ready.questionnaire.id}/questions/0001`,
      { answer: '   ', basedOn: null },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'invalid-body' });
  });

  it('un CSV de Excel en español (con ";"): sus preguntas, en la columna "Pregunta"', async () => {
    const file = csvWith(['Nº;Pregunta', '1;¿Tenéis ISO 27001?', '2;¿Auditáis los accesos?']);
    const questionnaire = await uploadQuestionnaire(ana, 'clientes.csv', file);
    notApproved = questionnaire.id;

    const detail = await waitForStatus(ana, questionnaire.id, 'READY');
    expect(detail.questions.map((question) => question.text)).toEqual([
      '¿Tenéis ISO 27001?',
      '¿Auditáis los accesos?',
    ]);
    // Con preguntas por revisar no se aprueba.
    const approve = await call(ana, 'POST', `/questionnaires/${questionnaire.id}/approve`);
    expect(approve.status).toBe(409);
    expect(await approve.json()).toMatchObject({ code: 'questions-to-review' });
  }, 150_000);

  it('una llave de API (system): lista, ve y exporta solo lo aprobado; 403 en todo lo demás', async () => {
    const approved = ready.questionnaire.id;
    const system = await systemFor(ana);
    try {
      // Solo lo aprobado: ni en la lista ni en el detalle aparece lo que nadie ha aprobado aún.
      const list = QuestionnaireList.parse(
        await (await system.call('GET', '/questionnaires')).json(),
      );
      expect(list.items.map((item) => item.id)).toContain(approved);
      expect(list.items.map((item) => item.id)).not.toContain(notApproved);
      expect((await system.call('GET', `/questionnaires/${approved}`)).status).toBe(200);
      const draft = await system.call('GET', `/questionnaires/${notApproved}`);
      expect(draft.status).toBe(403);
      expect(await draft.json()).toMatchObject({ code: 'questionnaire-not-approved' });
      const exported = await system.call('POST', `/questionnaires/${approved}/export`);
      expect(exported.status).toBe(200);
      expect(ExportTicket.parse(await exported.json()).url).toContain('export.xlsx');

      const early = await system.call('POST', `/questionnaires/${notApproved}/export`);
      expect(early.status).toBe(403);
      expect(await early.json()).toMatchObject({ code: 'questionnaire-not-approved' });

      // Subir, corregir, aprobar, cancelar, los documentos y los avisos en vivo: no.
      for (const [method, path, body] of [
        ['POST', '/questionnaires/uploads', {}],
        ['PATCH', `/questionnaires/${notApproved}/questions/0001`, { answer: 'x', basedOn: null }],
        ['POST', `/questionnaires/${notApproved}/approve`, undefined],
        ['DELETE', `/questionnaires/${notApproved}`, undefined],
        ['GET', '/documents', undefined],
        ['POST', '/documents/uploads', {}],
        [
          'POST',
          '/realtime/auth',
          { socketId: '1.2', channelName: `private-company-${ana.companyId}` },
        ],
      ] as const) {
        const response = await system.call(method, path, body);
        expect(response.status, `${method} ${path}`).toBe(403);
        expect(await response.json()).toMatchObject({ code: 'forbidden' });
      }
    } finally {
      await system.revoke();
    }
  }, 60_000); // varias llamadas y una exportación: en frío pasan de 5 s

  it('la llave de otra empresa no ve nada de esta: 404, y su lista no lo trae', async () => {
    const approved = ready.questionnaire.id;
    const other = await systemFor(beto);
    try {
      expect((await other.call('GET', `/questionnaires/${approved}`)).status).toBe(404);
      expect((await other.call('POST', `/questionnaires/${approved}/export`)).status).toBe(404);
      const list = QuestionnaireList.parse(
        await (await other.call('GET', '/questionnaires')).json(),
      );
      expect(list.items.map((item) => item.id)).not.toContain(approved);
    } finally {
      await other.revoke();
    }
  });

  it('un archivo que no es un Excel: FAILED con el motivo, y sale QuestionnaireFailed', async () => {
    const questionnaire = await uploadQuestionnaire(
      ana,
      'roto.xlsx',
      new TextEncoder().encode('esto no es un Excel'),
    );

    const failed = await waitForStatus(ana, questionnaire.id, 'FAILED');
    expect(failed.questionnaire.failureReason).toBe('el archivo no se pudo leer');
    expect(failed.questions).toEqual([]);
    const [event] = await eventsOf('QuestionnaireFailed', questionnaire.id);
    expect(event!.detail.data).toEqual({
      questionnaireId: questionnaire.id,
      reason: 'el archivo no se pudo leer',
      fileName: 'roto.xlsx',
    });
  }, 150_000);

  it('la empresa B no ve el cuestionario de A: 404, y su lista no lo trae', async () => {
    const response = await call(beto, 'GET', `/questionnaires/${ready.questionnaire.id}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'questionnaire-not-found' });
    const list = QuestionnaireList.parse(await (await call(beto, 'GET', '/questionnaires')).json());
    expect(list.items).toEqual([]);
    // Y A sí lo ve en la suya.
    const mine = QuestionnaireList.parse(await (await call(ana, 'GET', '/questionnaires')).json());
    expect(mine.items.map((item) => item.id)).toContain(ready.questionnaire.id);
  });

  it('cancelar una subida: 204 si sigue esperando el archivo; 409 si ya se leyó', async () => {
    const response = await call(ana, 'POST', '/questionnaires/uploads', {
      fileName: 'nunca-llega.xlsx',
      size: 10,
    });
    const { questionnaire } = QuestionnaireUploadTicket.parse(await response.json());

    expect((await call(ana, 'DELETE', `/questionnaires/${questionnaire.id}`)).status).toBe(204);
    expect((await call(ana, 'GET', `/questionnaires/${questionnaire.id}`)).status).toBe(404);
    const done = await call(ana, 'DELETE', `/questionnaires/${ready.questionnaire.id}`);
    expect(done.status).toBe(409);
    expect(await done.json()).toMatchObject({ code: 'questionnaire-not-pending' });
  });

  it('body no válido: 400 invalid-body (un PDF, size 0, más de 5 MB)', async () => {
    for (const body of [
      { fileName: 'politica.pdf', size: 10 },
      { fileName: 'a.xlsx', size: 0 },
      { fileName: 'a.xlsx', size: 5 * 1024 * 1024 + 1 },
    ]) {
      const response = await call(ana, 'POST', '/questionnaires/uploads', body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'invalid-body' });
    }
  });

  it('un id mal formado: 400 invalid-id', async () => {
    const response = await call(ana, 'GET', '/questionnaires/no-es-un-id');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'invalid-id' });
  });
});
