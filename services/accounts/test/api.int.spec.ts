// Pruebas de la API desplegada: cookies, refresh y authorizer a través de API Gateway (o del proxy de
// next dev). No pasan por Google: la sesión se firma aquí con la clave privada de SSM, y los refresh
// se guardan directamente en la tabla. Al terminar borra lo que creó.
//   npm run test:int -- accounts        (ver scripts/test-int.sh)
import { randomBytes } from 'node:crypto';
import { createAccessTokenSigner } from '@answertrail/auth';
import { MeResponse } from '@answertrail/contracts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DeleteCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashToken } from '../src/domain/hash';
import { createAccountsStore } from '../src/store/accounts-store';

const endpoint = process.env.LOCALSTACK_URL;
const apiBase = process.env.API_BASE;
const env = process.env.ENV_NAME ?? 'dev';
if (!endpoint || !apiBase) {
  throw new Error('Faltan LOCALSTACK_URL y API_BASE (usa npm run test:int -- accounts)');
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

// Lo que esta prueba crea en la tabla, para borrarlo al final.
const created: { PK: string; SK: string }[] = [];

const SESSION_SET = /^at_session=[^;]+; Path=\/; Max-Age=900; HttpOnly; SameSite=Strict$/;
const REFRESH_SET =
  /^at_refresh=[^;]+; Path=\/api\/auth; Max-Age=604800; HttpOnly; SameSite=Strict$/;
const CLEARED = [
  'at_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
  'at_refresh=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Strict',
];

/** Da de alta una empresa con su admin, y apunta sus ítems para borrarlos al final. */
async function newCompany(id: string, name: string): Promise<string> {
  const email = `${id}@example.com`;
  const { userId: admin } = await store.createCompany({
    companyId: id,
    companyName: name,
    adminEmail: email,
    adminName: 'Ana',
  });
  created.push(
    { PK: `COMPANY#${id}`, SK: 'PROFILE' },
    { PK: `COMPANY#${id}`, SK: `USER#${admin}` },
    { PK: `EMAIL#${email}`, SK: 'EMAIL' },
  );
  return admin;
}

/** Un refresh token vivo de este usuario, guardado directamente en la tabla. */
async function newRefresh(forUser = userId, forCompany = companyId): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await store.saveRefresh(hashToken(token), {
    companyId: forCompany,
    userId: forUser,
    expiresAt: Math.floor(Date.now() / 1000) + 604_800,
  });
  created.push({ PK: `REFRESH#${hashToken(token)}`, SK: 'REFRESH' });
  return token;
}

async function call(
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  // Los refresh que crea el servidor al rotar también se borran al final.
  for (const header of response.headers.getSetCookie()) {
    const token = /^at_refresh=([^;]+)/.exec(header)?.[1];
    if (token) created.push({ PK: `REFRESH#${hashToken(token)}`, SK: 'REFRESH' });
  }
  return response;
}

/** ¿Una cookie con esta Path viaja a esta ruta? (la regla de los navegadores, RFC 6265) */
function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

/**
 * Un navegador mínimo: guarda las Set-Cookie y en cada petición manda solo las cookies cuya Path
 * casa con la ruta que ve el navegador (/api/…, la del proxy de next dev). Así se prueba lo que un
 * navegador manda de verdad, no lo que el test decida mandar.
 */
class Browser {
  private readonly jar = new Map<string, { value: string; path: string }>();

  set(name: string, value: string, path: string): void {
    this.jar.set(name, { value, path });
  }

  has(name: string): boolean {
    return this.jar.has(name);
  }

  async call(method: string, route: string): Promise<Response> {
    const browserPath = `/api${route}`;
    const cookie = [...this.jar]
      .filter(([, c]) => pathMatches(browserPath, c.path))
      .map(([name, c]) => `${name}=${c.value}`)
      .join('; ');
    const response = await call(method, route, { cookie: cookie || undefined });
    for (const header of response.headers.getSetCookie()) this.store(header);
    return response;
  }

  private store(header: string): void {
    const [pair = '', ...attributes] = header.split(';').map((part) => part.trim());
    const [name = '', ...value] = pair.split('=');
    const path = attributes.find((a) => a.startsWith('Path='))?.slice('Path='.length) ?? '/';
    if (attributes.includes('Max-Age=0')) this.jar.delete(name);
    else this.jar.set(name, { value: value.join('='), path });
  }
}

beforeAll(async () => {
  userId = await newCompany(companyId, 'Integración');
  const { Parameter } = await new SSMClient(aws).send(
    new GetParameterCommand({ Name: `/answertrail/${env}/jwt/private-key`, WithDecryption: true }),
  );
  session = await createAccessTokenSigner(Parameter!.Value!)({ userId, companyId, role: 'admin' });
});

afterAll(async () => {
  for (const key of created) {
    await doc.send(new DeleteCommand({ TableName: tableName, Key: key }));
  }
});

describe('la API de accounts desplegada', () => {
  it('GET /me sin cookie: 401 { code: "unauthorized" }', async () => {
    const response = await call('GET', '/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'unauthorized' });
  });

  it('GET /me con at_session: 200 con el perfil', async () => {
    const response = await call('GET', '/me', { cookie: `at_session=${session}` });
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
      cookie: `at_refresh=${await newRefresh()}`,
    });
    expect(response.status).toBe(204);
    const [sessionCookie, refreshCookie] = response.headers.getSetCookie();
    expect(sessionCookie).toMatch(SESSION_SET);
    expect(refreshCookie).toMatch(REFRESH_SET);
    // La sesión nueva sirve.
    const newSession = sessionCookie!.split(';')[0];
    expect((await call('GET', '/me', { cookie: newSession })).status).toBe(200);
  });

  it('dos pestañas refrescan con el mismo token: la que pierde no borra la sesión de la otra', async () => {
    const browser = new Browser();
    const r0 = await newRefresh();
    browser.set('at_refresh', r0, '/api/auth');
    expect((await browser.call('POST', '/auth/refresh')).status).toBe(204); // la primera pestaña
    // La segunda pestaña salió con el token viejo antes de que llegara el nuevo.
    const loser = await call('POST', '/auth/refresh', { cookie: `at_refresh=${r0}` });
    expect(loser.status).toBe(401);
    expect(await loser.json()).toMatchObject({ code: 'invalid-refresh' });
    expect(loser.headers.getSetCookie()).toEqual([]); // no toca las cookies compartidas
    expect((await browser.call('GET', '/me')).status).toBe(200);
  });

  it('usuario eliminado (se borra su USER#): 401 user-removed y borra las cookies', async () => {
    const otherCompany = `${companyId}-b`;
    const removed = await newCompany(otherCompany, 'Otra');
    const refresh = await newRefresh(removed, otherCompany);
    await doc.send(
      new DeleteCommand({
        TableName: tableName,
        Key: { PK: `COMPANY#${otherCompany}`, SK: `USER#${removed}` },
      }),
    );
    const response = await call('POST', '/auth/refresh', { cookie: `at_refresh=${refresh}` });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'user-removed' });
    expect(response.headers.getSetCookie()).toEqual(CLEARED);
  });

  it('logout desde el navegador: at_refresh viaja a /auth/logout y queda revocado', async () => {
    const browser = new Browser();
    const refresh = await newRefresh();
    browser.set('at_session', session, '/');
    browser.set('at_refresh', refresh, '/api/auth');
    expect((await browser.call('POST', '/auth/logout')).status).toBe(204);
    expect(browser.has('at_session') || browser.has('at_refresh')).toBe(false);
    const reuse = await call('POST', '/auth/refresh', { cookie: `at_refresh=${refresh}` });
    expect(reuse.status).toBe(401);
    expect(await reuse.json()).toMatchObject({ code: 'invalid-refresh' });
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

    const allowed = await invoke(`at_session=${session}`);
    expect(allowed.error).toBeUndefined();
    expect(allowed.body.policyDocument.Statement[0].Effect).toBe('Allow');
    expect(allowed.body.context).toEqual({ userId, companyId, role: 'admin' });

    const denied = await invoke('at_session=falso');
    expect(denied.error).toBeDefined();
    expect(denied.body.errorMessage).toBe('Unauthorized');
  });
});
