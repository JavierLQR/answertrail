// La saga del cupo (fase 3), desplegada y de punta a punta: questionnaires lee el archivo y pide el
// cupo (SUBMITTED), usage reserva o rechaza, y el cuestionario se responde o queda "sin cupo"
// (NO_QUOTA). Cada caso con su empresa de usar y tirar (it-<hora>-q…), en free: 50 preguntas al mes.
// El paquete se "compra a mano": una compra escrita en la tabla de billing, que su relay publica
// (CreditsPurchased) y usage suma, como tras un pago de Stripe.
//   npm run test:int -- questionnaires        (ver scripts/test-int.sh)
import { execFileSync } from 'node:child_process';
import { createAccessTokenSigner, type Principal } from '@answertrail/auth';
import {
  QuestionnaireDetail,
  type QuestionnaireStatus,
  QuestionnaireUploadTicket,
  QuestionnaireView,
  UsageView,
} from '@answertrail/contracts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { beforeAll, describe, expect, it } from 'vitest';

import { xlsxWith } from '../src/domain/test-files';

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
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(aws));

const run = `it-${Date.now()}`;
const withQuota: Principal = { userId: '', companyId: `${run}-q`, role: 'admin' };
const outOfQuota: Principal = { userId: '', companyId: `${run}-n`, role: 'admin' };
const twoAtOnce: Principal = { userId: '', companyId: `${run}-d`, role: 'admin' };
const sessions = new Map<Principal, string>();

beforeAll(async () => {
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  const sign = createAccessTokenSigner(Parameter!.Value!);
  for (const user of [withQuota, outOfQuota, twoAtOnce]) {
    user.userId = execFileSync(
      'npm',
      [
        'run',
        '-s',
        'create-company',
        '-w',
        'services/accounts',
        '--',
        user.companyId,
        'Cupo',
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
    sessions.set(user, await sign(user));
  }
}, 60_000);

function call(user: Principal, method: string, path: string) {
  return fetch(`${apiBase}${path}`, {
    method,
    headers: { cookie: `at_session=${sessions.get(user)}` },
  });
}

/** Un Excel con n preguntas, subido como lo haría el navegador (ticket y POST a S3). */
async function uploadQuestions(user: Principal, n: number) {
  const rows = [['Pregunta'], ...Array.from({ length: n }, (_, i) => [`¿Control ${i + 1}?`])];
  const content = await xlsxWith(rows);
  const response = await fetch(`${apiBase}/questionnaires/uploads`, {
    method: 'POST',
    headers: {
      cookie: `at_session=${sessions.get(user)}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ fileName: `${n}-preguntas.xlsx`, size: content.length }),
  });
  expect(response.status).toBe(201);
  const ticket = QuestionnaireUploadTicket.parse(await response.json());
  const form = new FormData();
  for (const [field, value] of Object.entries(ticket.upload.fields)) form.append(field, value);
  form.append('file', new Blob([content]));
  expect((await fetch(ticket.upload.url, { method: 'POST', body: form })).status).toBe(204);
  return ticket.questionnaire.id;
}

async function detail(user: Principal, id: string) {
  return QuestionnaireDetail.parse(await (await call(user, 'GET', `/questionnaires/${id}`)).json());
}

/** Espera (hasta 4 minutos: Lambdas en frío y muchas preguntas) a uno de esos estados. */
async function waitFor(user: Principal, id: string, statuses: QuestionnaireStatus[]) {
  for (let i = 0; i < 240; i += 1) {
    const found = await detail(user, id);
    if (statuses.includes(found.questionnaire.status)) return found;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`El cuestionario ${id} no llegó a ${statuses.join(' ni ')}`);
}

async function usage(user: Principal): Promise<UsageView> {
  const response = await call(user, 'GET', '/usage');
  expect(response.status).toBe(200);
  return UsageView.parse(await response.json());
}

/** Espera (hasta 1 minuto) a que el uso cumpla algo: llega por eventos. */
async function usageWhen(user: Principal, done: (view: UsageView) => boolean) {
  for (let i = 0; i < 60; i += 1) {
    const view = await usage(user);
    if (done(view)) return view;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`El uso de ${user.companyId} no llegó a lo esperado`);
}

describe('la saga del cupo, desplegada', () => {
  it('con cupo: se reserva, se responde y el mes lo cuenta (con el coste estimado)', async () => {
    const id = await uploadQuestions(withQuota, 3);
    const ready = await waitFor(withQuota, id, ['READY']);
    expect(ready.questionnaire).toMatchObject({ total: 3, done: 3 });
    const view = await usage(withQuota);
    expect(view).toMatchObject({ plan: 'free', questionsUsed: 3, credits: 0 });
    // Sin la IA configurada no hay tokens; con ella, el coste sale de ellos.
    expect(view.estimatedCostUsd).toBeCloseTo((view.tokens / 1_000_000) * 0.4, 6);
  }, 300_000);

  it('sin cupo (51 en free): NO_QUOTA y nada respondido; con el paquete, reintentar lo responde', async () => {
    const id = await uploadQuestions(outOfQuota, 51);
    const blocked = await waitFor(outOfQuota, id, ['NO_QUOTA']);
    expect(blocked.questions.every((question) => question.status === 'HELD')).toBe(true);
    await expect(usage(outOfQuota)).resolves.toMatchObject({ questionsUsed: 0, credits: 0 });

    // Sin créditos aún, reintentar vuelve a pedir el cupo y vuelve a quedar sin él.
    expect((await call(outOfQuota, 'POST', `/questionnaires/${id}/retry`)).status).toBe(200);
    await waitFor(outOfQuota, id, ['NO_QUOTA']);

    await doc.send(
      new PutCommand({
        TableName: `answertrail-billing-${env}`,
        Item: {
          PK: `COMPANY#${outOfQuota.companyId}`,
          SK: `PURCHASE#cs_${run}`,
          type: 'purchase',
          credits: 200,
        },
      }),
    );
    await usageWhen(outOfQuota, (view) => view.credits === 200);

    const retried = await call(outOfQuota, 'POST', `/questionnaires/${id}/retry`);
    expect(retried.status).toBe(200);
    expect(QuestionnaireView.parse(await retried.json()).status).toBe('SUBMITTED');
    const ready = await waitFor(outOfQuota, id, ['READY']);
    expect(ready.questionnaire).toMatchObject({ total: 51, done: 51 });
    // Primero el mes (50) y después los créditos (1).
    await expect(usage(outOfQuota)).resolves.toMatchObject({ questionsUsed: 50, credits: 199 });

    // Ya no está sin cupo: reintentar otra vez, 409.
    const again = await call(outOfQuota, 'POST', `/questionnaires/${id}/retry`);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'questionnaire-not-blocked' });
  }, 600_000);

  it('dos a la vez con cupo para uno (30 y 30 de 50): uno se responde y el otro queda sin cupo', async () => {
    const ids = await Promise.all([uploadQuestions(twoAtOnce, 30), uploadQuestions(twoAtOnce, 30)]);
    const finals = await Promise.all(
      ids.map((id) => waitFor(twoAtOnce, id, ['READY', 'NO_QUOTA'])),
    );
    expect(finals.map((found) => found.questionnaire.status).sort()).toEqual(['NO_QUOTA', 'READY']);
    // Nunca se pasa del límite.
    await expect(usage(twoAtOnce)).resolves.toMatchObject({ questionsUsed: 30 });
  }, 300_000);
});
