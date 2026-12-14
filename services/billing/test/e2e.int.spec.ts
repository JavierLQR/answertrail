// Planes y cobros, desplegados y de punta a punta: sin claves de Stripe (503 y todo en free); el plan
// a mano (set-plan.sh) que llega por PlanChanged a usage, documents y accounts; y los webhooks de
// Stripe firmados (con una clave de prueba de mentira: los que no llaman a Stripe), que acaban en
// créditos (usage) y en correos (emails). Una empresa de usar y tirar (it-<hora>-pay).
//   npm run test:int -- billing        (ver scripts/test-int.sh)
import { execFileSync } from 'node:child_process';
import { createAccessTokenSigner } from '@answertrail/auth';
import { BillingView, DocumentList, UsageView } from '@answertrail/contracts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createBillingStore } from '../src/store/billing-store';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- billing)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const ssm = new SSMClient(aws);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const store = createBillingStore(doc, `answertrail-billing-${env}`);
const stripeParam = `/answertrail/${env}/stripe`;

const run = `it-${Date.now()}`;
const companyId = `${run}-pay`;
const WEBHOOK_SECRET = `whsec_e2e_${Date.now()}`;
let session: string;

/** Lo que los scripts necesitan para hablar con el LocalStack de la prueba. */
const scriptEnv = (table: string) => ({
  ...process.env,
  TABLE_NAME: table,
  AWS_ENDPOINT_URL: endpoint,
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: 'us-east-1',
});
const root = new URL('../../..', import.meta.url).pathname;

beforeAll(async () => {
  await ssm.send(new DeleteParameterCommand({ Name: stripeParam })).catch(() => undefined);
  const adminId = execFileSync(
    'npm',
    ['run', '-s', 'create-company', '-w', 'services/accounts', '--'].concat([
      companyId,
      'Pagos',
      `${companyId}@example.com`,
      'Ana',
    ]),
    { cwd: root, env: scriptEnv(`answertrail-accounts-${env}`) },
  )
    .toString()
    .trim();
  const { Parameter } = await ssm.send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  session = await createAccessTokenSigner(Parameter!.Value!)({
    userId: adminId,
    companyId,
    role: 'admin',
  });
}, 60_000);

afterAll(async () => {
  // El ensayo vuelve a quedar sin claves de Stripe.
  await ssm.send(new DeleteParameterCommand({ Name: stripeParam })).catch(() => undefined);
});

function call(method: string, path: string, body?: unknown) {
  return fetch(`${apiBase}${path}`, {
    method,
    headers: {
      cookie: `at_session=${session}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Repite `check` hasta que devuelva algo (hasta 1 minuto): lo que llega por eventos tarda. */
async function eventually<T>(check: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 60; i += 1) {
    const value = await check();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('No llegó a tiempo');
}

const setPlan = (plan: string) =>
  execFileSync('npm', ['run', '-s', 'set-plan', '-w', 'services/billing', '--', companyId, plan], {
    cwd: root,
    env: scriptEnv(`answertrail-billing-${env}`),
  });

const uploadTicket = () =>
  call('POST', '/documents/uploads', { fileName: 'politica.pdf', size: 1234 });
const invite = (email: string) => call('POST', '/team/invites', { email, role: 'member' });

/** Un webhook de Stripe firmado con `secret`, a la API desplegada. */
function webhook(event: object, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify(event);
  const signature = new Stripe('sk_test_de_mentira').webhooks.generateTestHeaderString({
    payload,
    secret,
  });
  return fetch(`${apiBase}/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    body: payload,
  });
}
const stripeEvent = (id: string, type: string, object: object) => ({
  id,
  object: 'event',
  type,
  created: Math.floor(Date.now() / 1000),
  data: { object },
});

describe('planes y cobros, desplegados', () => {
  it('sin claves de Stripe: GET /billing lo dice, todo en free; checkout y webhook, 503', async () => {
    const view = BillingView.parse(await (await call('GET', '/billing')).json());
    expect(view).toMatchObject({ configured: false, plan: 'free', status: 'none' });
    const checkout = await call('POST', '/billing/checkout', { plan: 'pro', interval: 'month' });
    expect(checkout.status).toBe(503);
    expect(await checkout.json()).toMatchObject({ code: 'billing-not-configured' });
    expect((await webhook(stripeEvent('evt_1', 'invoice.paid', {}))).status).toBe(503);
  }, 60_000); // la primera petición tras desplegar arranca la Lambda en frío

  it('el plan a mano: PlanChanged sube y baja los límites de documentos y personas, sin borrar nada', async () => {
    // Free: 5 documentos y 1 persona (el admin).
    for (let i = 0; i < 5; i += 1) expect((await uploadTicket()).status).toBe(201);
    const sixth = await uploadTicket();
    expect(sixth.status).toBe(409);
    expect(await sixth.json()).toMatchObject({ code: 'document-limit' });
    const blocked = await invite(`eva-${companyId}@example.com`);
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: 'seat-limit' });

    setPlan('business');
    const billing = BillingView.parse(await (await call('GET', '/billing')).json());
    expect(billing).toMatchObject({ plan: 'business', status: 'active' });
    await eventually(async () => {
      const usage = UsageView.parse(await (await call('GET', '/usage')).json());
      return usage.plan === 'business' ? usage : undefined;
    });
    await eventually(async () => ((await uploadTicket()).status === 201 ? true : undefined));
    await eventually(async () =>
      (await invite(`eva-${companyId}@example.com`)).status === 201 ? true : undefined,
    );

    // Bajar a free: no se borra nada, pero no deja subir más. Se espera a que el límite llegue a
    // documents antes de probar (una subida de antes aún entraría y sería una más).
    setPlan('free');
    await eventually(async () => {
      const { Item } = await doc.send(
        new GetCommand({
          TableName: `answertrail-documents-${env}`,
          Key: { PK: `COMPANY#${companyId}`, SK: 'LIMITS' },
        }),
      );
      return Item?.documentsLimit === 5 ? Item : undefined;
    });
    const over = await uploadTicket();
    expect(over.status).toBe(409);
    expect(await over.json()).toMatchObject({ code: 'document-limit' });
    const listed = DocumentList.parse(await (await call('GET', '/documents')).json());
    expect(listed.items).toHaveLength(6);
  }, 300_000);

  it('webhooks firmados: el paquete suma una vez; la prueba que termina avisa a los admins; firma mala, 400', async () => {
    await ssm.send(
      new PutParameterCommand({
        Name: stripeParam,
        Type: 'SecureString',
        Overwrite: true,
        Value: JSON.stringify({ secretKey: 'sk_test_de_mentira', webhookSecret: WEBHOOK_SECRET }),
      }),
    );
    const customer = `cus_${run}`;
    await store.saveCustomer(companyId, customer);

    const paid = {
      id: `cs_${run}`,
      object: 'checkout.session',
      mode: 'payment',
      payment_status: 'paid',
      customer,
      client_reference_id: companyId,
    };
    const completed = stripeEvent(`evt_${run}_1`, 'checkout.session.completed', paid);
    expect((await webhook(completed)).status).toBe(200);
    expect((await webhook(completed)).status).toBe(200); // Stripe lo reintenta
    const asyncPaid = stripeEvent(`evt_${run}_2`, 'checkout.session.async_payment_succeeded', paid);
    expect((await webhook(asyncPaid)).status).toBe(200);
    await eventually(async () => {
      const usage = UsageView.parse(await (await call('GET', '/usage')).json());
      return usage.credits > 0 ? usage : undefined;
    });
    await new Promise((resolve) => setTimeout(resolve, 5000)); // por si llegara otra suma
    const usage = UsageView.parse(await (await call('GET', '/usage')).json());
    expect(usage.credits).toBe(200);

    const trialEnd = Math.floor(Date.now() / 1000) + 3 * 24 * 3600;
    const subscription = {
      id: `sub_${run}`,
      object: 'subscription',
      customer,
      status: 'trialing',
      trial_end: trialEnd,
      items: {
        object: 'list',
        data: [
          {
            price: {
              lookup_key: 'pro_month',
              product: 'answertrail_pro',
              recurring: { interval: 'month' },
            },
          },
        ],
      },
    };
    const willEnd = stripeEvent(
      `evt_${run}_3`,
      'customer.subscription.trial_will_end',
      subscription,
    );
    expect((await webhook(willEnd)).status).toBe(200);
    // emails lo apunta para el admin (sin clave de Brevo en el ensayo: SKIPPED no-key).
    const sent = await eventually(async () => {
      const { Items = [] } = await doc.send(
        new QueryCommand({
          TableName: `answertrail-emails-${env}`,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :send)',
          ExpressionAttributeValues: { ':pk': `COMPANY#${companyId}`, ':send': 'SEND#' },
        }),
      );
      const found = Items.find((item) => item.template === 'trial-ending');
      return found && found.status !== 'SENDING' ? found : undefined;
    });
    expect(sent).toMatchObject({ to: `${companyId}@example.com` });

    const forged = await webhook(stripeEvent(`evt_${run}_4`, 'invoice.paid', {}), 'whsec_otro');
    expect(forged.status).toBe(400);
    expect(await forged.json()).toMatchObject({ code: 'invalid-signature' });
  }, 300_000);
});
