// Pruebas de la API desplegada: cookies, refresh y authorizer a través de API Gateway (o del proxy de
// next dev). No pasan por Google: la sesión se firma aquí con la clave privada de SSM, y los refresh
// se guardan directamente en la tabla.
//   LOCALSTACK_URL=http://localhost:4567 API_BASE=<api_url de infra/shared> npm run test:int -w services/accounts
//   (con el proxy: API_BASE=http://localhost:3100/api)
import { randomBytes } from 'node:crypto';
import { createAccessTokenSigner } from '@answertrail/auth';
import { MeResponse } from '@answertrail/contracts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DeleteCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { beforeAll, describe, expect, it } from 'vitest';

import { hashToken } from '../src/domain/hash';
import { createAccountsStore } from '../src/store/accounts-store';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (la salida api_url, o <web>/api con el proxy)');
}

const aws = {
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
};
const tableName = `answertrail-accounts-${env}`;
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(aws));
const store = createAccountsStore(doc, tableName);

const companyId = `it-${Date.now()}`;
let userId: string;
let session: string;

const SESSION_SET = /^session=[^;]+; Path=\/; Max-Age=900; HttpOnly; SameSite=Strict$/;
const REFRESH_SET =
  /^refresh=[^;]+; Path=\/api\/auth\/refresh; Max-Age=604800; HttpOnly; SameSite=Strict$/;
const CLEARED = [
  'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
  'refresh=; Path=/api/auth/refresh; Max-Age=0; HttpOnly; SameSite=Strict',
];

/** Un refresh token vivo de este usuario, guardado directamente en la tabla. */
async function newRefresh(forUser = userId, forCompany = companyId): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await store.saveRefresh(hashToken(token), {
    companyId: forCompany,
    userId: forUser,
    expiresAt: Math.floor(Date.now() / 1000) + 604_800,
  });
  return token;
}

function call(method: string, path: string, options: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

beforeAll(async () => {
  ({ userId } = await store.createCompany({
    companyId,
    companyName: 'Integración',
    adminEmail: `${companyId}@example.com`,
    adminName: 'Ana',
  }));
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  session = await createAccessTokenSigner(Parameter!.Value!)({ userId, companyId, role: 'admin' });
});

describe('la API de accounts desplegada', () => {
  it('GET /me sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = await call('GET', '/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'unauthorized' });
  });

  it('GET /me con session: 200 con el perfil', async () => {
    const response = await call('GET', '/me', { cookie: `session=${session}` });
    expect(response.status).toBe(200);
    expect(MeResponse.parse(await response.json())).toEqual({
      userId,
      email: `${companyId}@example.com`,
      name: 'Ana',
      role: 'admin',
      companyId,
      companyName: 'Integración',
    });
  });

  it('POST /auth/refresh rota: 204 y dos Set-Cookie con sus atributos', async () => {
    const response = await call('POST', '/auth/refresh', {
      cookie: `refresh=${await newRefresh()}`,
    });
    expect(response.status).toBe(204);
    const [sessionCookie, refreshCookie] = response.headers.getSetCookie();
    expect(sessionCookie).toMatch(SESSION_SET);
    expect(refreshCookie).toMatch(REFRESH_SET);
    // La sesión nueva sirve.
    const newSession = sessionCookie!.split(';')[0];
    expect((await call('GET', '/me', { cookie: newSession })).status).toBe(200);
  });

  it('reusar el refresh viejo: 401 y las cookies borradas (Max-Age=0)', async () => {
    const refresh = await newRefresh();
    expect((await call('POST', '/auth/refresh', { cookie: `refresh=${refresh}` })).status).toBe(
      204,
    );
    const reused = await call('POST', '/auth/refresh', { cookie: `refresh=${refresh}` });
    expect(reused.status).toBe(401);
    expect(reused.headers.getSetCookie()).toEqual(CLEARED);
  });

  it('usuario eliminado (se borra su USER#): el refresh da 401 user-removed', async () => {
    const otherCompany = `${companyId}-b`;
    const { userId: removed } = await store.createCompany({
      companyId: otherCompany,
      companyName: 'Otra',
      adminEmail: `${otherCompany}@example.com`,
      adminName: 'Bea',
    });
    const refresh = await newRefresh(removed, otherCompany);
    await doc.send(
      new DeleteCommand({
        TableName: tableName,
        Key: { PK: `COMPANY#${otherCompany}`, SK: `USER#${removed}` },
      }),
    );
    const response = await call('POST', '/auth/refresh', { cookie: `refresh=${refresh}` });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'user-removed' });
  });

  it('POST /auth/logout: 204, cookies borradas, y ese refresh ya no sirve', async () => {
    const refresh = await newRefresh();
    const response = await call('POST', '/auth/logout', { cookie: `refresh=${refresh}` });
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual(CLEARED);
    expect((await call('POST', '/auth/refresh', { cookie: `refresh=${refresh}` })).status).toBe(
      401,
    );
  });

  it('POST /auth/google con un token basura: 401 invalid-google-token', async () => {
    const response = await call('POST', '/auth/google', { body: { idToken: 'basura' } });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'invalid-google-token' });
  });

  it('el authorizer desplegado permite un token válido y rechaza uno falso', async () => {
    // LocalStack no ejecuta el authorizer en el API Gateway: se invoca la Lambda directamente.
    const lambda = new LambdaClient(aws);
    const invoke = async (cookie: string) => {
      const result = await lambda.send(
        new InvokeCommand({
          FunctionName: `answertrail-accounts-authorizer-${env}`,
          Payload: JSON.stringify({
            type: 'REQUEST',
            methodArn: 'arn:aws:execute-api:us-east-1:000000000000:abc/dev/GET/me',
            headers: { Cookie: cookie },
          }),
        }),
      );
      return {
        error: result.FunctionError,
        body: JSON.parse(Buffer.from(result.Payload!).toString()),
      };
    };

    const allowed = await invoke(`session=${session}`);
    expect(allowed.error).toBeUndefined();
    expect(allowed.body.policyDocument.Statement[0].Effect).toBe('Allow');
    expect(allowed.body.context).toEqual({ userId, companyId, role: 'admin' });

    const denied = await invoke('session=falso');
    expect(denied.error).toBeDefined();
    expect(denied.body.errorMessage).toBe('Unauthorized');
  });
});
