// El historial (fase 4), desplegado y de punta a punta: cada acción de una persona, de una llave o
// de Stripe/el sistema deja su entrada con quién, una sola vez, y solo un admin lo ve. Una empresa
// de usar y tirar (it-<hora>-log), con personas sin límite (lo que dejaría un plan Enterprise).
//   npm run test:int -- audit        (ver scripts/test-int.sh)
import { execFileSync } from 'node:child_process';
import { createAccessTokenSigner } from '@answertrail/auth';
import {
  AuditPage,
  CreatedApiKey,
  QuestionnaireDetail,
  QuestionnaireUploadTicket,
  TokenResponse,
  UploadTicket,
} from '@answertrail/contracts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { beforeAll, describe, expect, it } from 'vitest';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- audit)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const companyId = `it-${Date.now()}-log`;
const root = new URL('../../..', import.meta.url).pathname;
const scriptEnv = (table: string) => ({
  ...process.env,
  TABLE_NAME: table,
  AWS_ENDPOINT_URL: endpoint,
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: 'us-east-1',
});
let adminId: string;
let admin: string;
let member: string;

beforeAll(async () => {
  adminId = execFileSync(
    'npm',
    ['run', '-s', 'create-company', '-w', 'services/accounts', '--'].concat([
      companyId,
      'Historial',
      `${companyId}@example.com`,
      'Ana',
    ]),
    { cwd: root, env: scriptEnv(`answertrail-accounts-${env}`) },
  )
    .toString()
    .trim();
  // Sin límite de personas, para poder invitar (en Free solo cabe el admin).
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
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  const sign = createAccessTokenSigner(Parameter!.Value!);
  admin = await sign({ userId: adminId, companyId, role: 'admin' });
  member = await sign({ userId: 'u_miembro', companyId, role: 'member' });
});

const call = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${apiBase}${path}`, {
    method,
    headers: {
      cookie: `at_session=${token}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Sube un archivo a S3 con el permiso del ticket, como el navegador. */
async function toS3(upload: { url: string; fields: Record<string, string> }, content: Uint8Array) {
  const form = new FormData();
  for (const [field, value] of Object.entries(upload.fields)) form.append(field, value);
  form.append('file', new Blob([content]));
  expect((await fetch(upload.url, { method: 'POST', body: form })).status).toBe(204);
}

/** Repite hasta que `check` devuelva algo (hasta 2 minutos: Lambdas en frío y colas por medio). */
async function eventually<T>(check: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 120; i += 1) {
    const value = await check();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('No llegó a tiempo');
}

/** El historial entero de la empresa, página a página. */
async function history() {
  const items: AuditPage['items'] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const response = await call(admin, 'GET', `/audit${query}`);
    expect(response.status).toBe(200);
    const page = AuditPage.parse(await response.json());
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

describe('el historial, desplegado', () => {
  it('un miembro no ve el historial: 403', async () => {
    expect((await call(member, 'GET', '/audit')).status).toBe(403);
  });

  it('cada acción deja su entrada con quién lo hizo, una sola vez', async () => {
    // El equipo: invitar y cancelar.
    const eva = `eva-${companyId}@example.com`;
    expect(
      (await call(admin, 'POST', '/team/invites', { email: eva, role: 'member' })).status,
    ).toBe(201);
    expect((await call(admin, 'DELETE', `/team/invites/${encodeURIComponent(eva)}`)).status).toBe(
      204,
    );
    // Leo entra directo en la tabla (aceptar es entrar con Google) y Ana lo quita.
    const leo = `u_leo${Date.now()}`;
    const leoEmail = `leo-${companyId}@example.com`;
    const accounts = `answertrail-accounts-${env}`;
    await doc.send(
      new PutCommand({
        TableName: accounts,
        Item: {
          PK: `EMAIL#${leoEmail}`,
          SK: 'EMAIL',
          type: 'email',
          companyId,
          userId: leo,
          role: 'member',
        },
      }),
    );
    await doc.send(
      new PutCommand({
        TableName: accounts,
        Item: {
          PK: `COMPANY#${companyId}`,
          SK: `USER#${leo}`,
          type: 'user',
          email: leoEmail,
          name: 'Leo',
          role: 'member',
        },
      }),
    );
    expect((await call(admin, 'DELETE', `/team/users/${leo}`)).status).toBe(204);

    // Una llave, que después descarga el Excel con su JWT de sistema.
    const created = await call(admin, 'POST', '/keys', { name: 'ERP' });
    expect(created.status).toBe(201);
    const key = CreatedApiKey.parse(await created.json());
    const exchanged = await fetch(`${apiBase}/auth/token`, {
      method: 'POST',
      headers: { 'x-api-key': key.secret },
    });
    const { accessToken } = TokenResponse.parse(await exchanged.json());

    // Un cuestionario de una pregunta (un CSV): se lee, se responde, se revisa, se aprueba y se
    // descarga dos veces (la persona y la llave).
    const csv = new TextEncoder().encode('Pregunta\n¿Usáis MFA?');
    const ticketResponse = await call(admin, 'POST', '/questionnaires/uploads', {
      fileName: 'seguridad.csv',
      size: csv.length,
    });
    expect(ticketResponse.status).toBe(201);
    const ticket = QuestionnaireUploadTicket.parse(await ticketResponse.json());
    await toS3(ticket.upload, csv);
    const id = ticket.questionnaire.id;
    const ready = await eventually(async () => {
      const response = await call(admin, 'GET', `/questionnaires/${id}`);
      const detail = QuestionnaireDetail.parse(await response.json());
      return detail.questionnaire.status === 'READY' ? detail : undefined;
    });
    const [question] = ready.questions;
    const reviewed = await call(admin, 'PATCH', `/questionnaires/${id}/questions/${question!.id}`, {
      answer: 'Sí, en todas las cuentas.',
      basedOn: question!.reviewedAt,
    });
    expect(reviewed.status).toBe(200);
    expect((await call(admin, 'POST', `/questionnaires/${id}/approve`)).status).toBe(200);
    expect((await call(admin, 'POST', `/questionnaires/${id}/export`)).status).toBe(200);
    const byKey = await fetch(`${apiBase}/questionnaires/${id}/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(byKey.status).toBe(200);
    expect((await call(admin, 'DELETE', `/keys/${key.keyId}`)).status).toBe(204);

    // Un documento que no es un PDF: llega, falla al leerlo y se borra.
    const bytes = new TextEncoder().encode('esto no es un PDF');
    const docResponse = await call(admin, 'POST', '/documents/uploads', {
      fileName: 'politica.pdf',
      size: bytes.length,
    });
    expect(docResponse.status).toBe(201);
    const docTicket = UploadTicket.parse(await docResponse.json());
    await toS3(docTicket.upload, bytes);
    await eventually(async () => {
      const response = await call(admin, 'GET', `/documents/${docTicket.document.id}`);
      const { status } = (await response.json()) as { status: string };
      return status === 'FAILED' ? status : undefined;
    });
    expect((await call(admin, 'DELETE', `/documents/${docTicket.document.id}`)).status).toBe(204);

    // El webhook: guardar, rotar el secreto y quitarlo.
    expect(
      (await call(admin, 'PUT', '/webhook', { url: 'https://erp.example.com/hooks' })).status,
    ).toBeLessThan(300);
    expect((await call(admin, 'POST', '/webhook/secret')).status).toBe(200);
    expect((await call(admin, 'DELETE', '/webhook')).status).toBe(204);

    // Un plan a mano: lo publica billing, sin nadie detrás (el sistema).
    execFileSync(
      'npm',
      ['run', '-s', 'set-plan', '-w', 'services/billing', '--', companyId, 'business'],
      { cwd: root, env: scriptEnv(`answertrail-billing-${env}`) },
    );

    const who = (name: string, kind: 'person' | 'key' = 'person') =>
      expect.objectContaining({ name, kind });
    const expected: [string, unknown][] = [
      ['UserJoined', who('Ana')],
      ['UserInvited', who('Ana')],
      ['InviteCancelled', who('Ana')],
      ['UserJoined', who('Leo')],
      ['UserRemoved', who('Ana')],
      ['ApiKeyCreated', who('Ana')],
      ['QuestionnaireReceived', who('Ana')],
      ['QuestionnaireReady', null], // un hito del sistema, aunque el evento lleve a Ana
      ['QuestionReviewed', who('Ana')],
      ['QuestionnaireApproved', who('Ana')],
      ['QuestionnaireExported', who('Ana')],
      ['QuestionnaireExported', who('ERP', 'key')],
      ['ApiKeyDeleted', who('Ana')],
      ['DocumentReceived', who('Ana')],
      ['DocumentFailed', null],
      ['DocumentDeleted', who('Ana')],
      ['WebhookChanged', who('Ana')],
      ['WebhookChanged', who('Ana')],
      ['WebhookChanged', who('Ana')],
      ['PlanChanged', null],
    ];
    const entries = await eventually(async () => {
      const found = await history();
      return found.length >= expected.length ? found : undefined;
    });
    // Una entrada por evento, nunca dos.
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    const pairs = entries.map((entry) => [entry.type, entry.actor]);
    for (const pair of expected) expect(pairs).toContainEqual(pair);
    expect(entries).toHaveLength(expected.length);
    // Los datos hablan del archivo, aunque el documento ya no exista.
    expect(entries.find((entry) => entry.type === 'DocumentDeleted')?.data).toMatchObject({
      fileName: 'politica.pdf',
    });
    // Quitar el webhook dice cuál quitó.
    expect(
      entries.find((entry) => entry.type === 'WebhookChanged' && entry.data.action === 'deleted')
        ?.data,
    ).toEqual({ action: 'deleted', url: 'https://erp.example.com/hooks' });
    expect(JSON.stringify(entries)).not.toContain('whsec_');
  }, 600_000);
});
