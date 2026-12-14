// Pruebas de la API desplegada: cookies, refresh y authorizer a través de API Gateway (o del proxy de
// next dev). No pasan por Google: la sesión se firma aquí con la clave privada de SSM, y los refresh
// se guardan directamente en la tabla. Al terminar borra lo que creó.
//   npm run test:int -- accounts        (ver scripts/test-int.sh)
import { randomBytes } from 'node:crypto';
import { createAccessTokenSigner } from '@answertrail/auth';
import {
  ApiKeyList,
  CreatedApiKey,
  MeResponse,
  TeamInvite,
  TeamView,
  TokenResponse,
} from '@answertrail/contracts';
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
let sign: ReturnType<typeof createAccessTokenSigner>;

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
  options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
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
  sign = createAccessTokenSigner(Parameter!.Value!);
  session = await sign({ userId, companyId, role: 'admin' });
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

describe('el equipo y las llaves, desplegados', () => {
  const admin = () => ({ cookie: `at_session=${session}` });

  it('en free (solo el admin) invitar es 409 seat-limit; con un plan de más personas, se puede', async () => {
    const email = `free-${companyId}@example.com`;
    const blocked = await call('POST', '/team/invites', {
      ...admin(),
      body: { email, role: 'member' },
    });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: 'seat-limit' });
    // Lo que haría el PlanChanged de un plan Pro (5 personas), escrito directamente.
    created.push({ PK: `COMPANY#${companyId}`, SK: 'LIMITS' });
    await expect(store.saveSeatLimit(companyId, 5, new Date().toISOString())).resolves.toBe(true);
  });

  it('invitar: 201 y sale en GET /team; repetido, 409 email-taken; cancelar, 204', async () => {
    const email = `inv-${companyId}@example.com`;
    created.push(
      { PK: `COMPANY#${companyId}`, SK: `INVITE#${email}` },
      { PK: `EMAIL#${email}`, SK: 'EMAIL' },
    );
    const invited = await call('POST', '/team/invites', {
      ...admin(),
      body: { email: email.toUpperCase(), role: 'member' },
    });
    expect(invited.status).toBe(201);
    expect(TeamInvite.parse(await invited.json())).toMatchObject({ email, role: 'member' });

    const team = TeamView.parse(await (await call('GET', '/team', admin())).json());
    expect(team.users.map((user) => user.userId)).toEqual([userId]);
    expect(team.invites.map((pending) => pending.email)).toEqual([email]);

    const again = await call('POST', '/team/invites', {
      ...admin(),
      body: { email, role: 'admin' },
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'email-taken' });

    const path = `/team/invites/${encodeURIComponent(email)}`;
    expect((await call('DELETE', path, admin())).status).toBe(204);
    const after = TeamView.parse(await (await call('GET', '/team', admin())).json());
    expect(after.invites).toEqual([]);
  });

  it('quitar a alguien: 204, y su sesión ya no se renueva; a uno mismo, 409', async () => {
    const email = `bob-${companyId}@example.com`;
    // Aceptar la invitación es entrar con Google: aquí se acepta directamente en la tabla.
    await store.createInvite(
      { companyId, email, role: 'member', invitedBy: userId, expiresAt: 2_000_000_000 },
      0,
    );
    const bob = await store.acceptInvite(
      { companyId, email, role: 'member', expiresAt: 2_000_000_000 },
      'Bob',
    );
    created.push(
      { PK: `COMPANY#${companyId}`, SK: `USER#${bob?.userId}` },
      { PK: `EMAIL#${email}`, SK: 'EMAIL' },
    );
    const bobRefresh = await newRefresh(bob?.userId);

    expect((await call('DELETE', `/team/users/${bob?.userId}`, admin())).status).toBe(204);
    const refreshed = await call('POST', '/auth/refresh', { cookie: `at_refresh=${bobRefresh}` });
    expect(refreshed.status).toBe(401);
    expect(await refreshed.json()).toMatchObject({ code: 'user-removed' });

    const self = await call('DELETE', `/team/users/${userId}`, admin());
    expect(self.status).toBe(409);
    expect(await self.json()).toMatchObject({ code: 'cannot-remove-yourself' });
  });

  it('un admin quitado no crea llaves ni invita con su JWT de antes: 403, y no queda nada suyo', async () => {
    const email = `carla-${companyId}@example.com`;
    await store.createInvite(
      { companyId, email, role: 'admin', invitedBy: userId, expiresAt: 2_000_000_000 },
      0,
    );
    const carla = await store.acceptInvite(
      { companyId, email, role: 'admin', expiresAt: 2_000_000_000 },
      'Carla',
    );
    created.push(
      { PK: `COMPANY#${companyId}`, SK: `USER#${carla?.userId}` },
      { PK: `EMAIL#${email}`, SK: 'EMAIL' },
    );
    const carlaSession = await sign({ userId: carla!.userId, companyId, role: 'admin' });
    expect((await call('DELETE', `/team/users/${carla?.userId}`, admin())).status).toBe(204);

    // Su JWT aún no ha caducado, pero ya no es nadie en la empresa.
    const cookie = `at_session=${carlaSession}`;
    const key = await call('POST', '/keys', { cookie, body: { name: 'Puerta trasera' } });
    expect(key.status).toBe(403);
    const invite = await call('POST', '/team/invites', {
      cookie,
      body: { email: `vuelta-${companyId}@example.com`, role: 'admin' },
    });
    expect(invite.status).toBe(403);
    const keys = ApiKeyList.parse(await (await call('GET', '/keys', admin())).json());
    expect(keys.items).toEqual([]);
  });

  it('una llave: 201 con su secreto (una vez) → POST /auth/token da un JWT system; borrada, 401', async () => {
    const createdKey = await call('POST', '/keys', { ...admin(), body: { name: 'ERP' } });
    expect(createdKey.status).toBe(201);
    // Lleva el secreto: ningún proxy ni navegador lo guarda.
    expect(createdKey.headers.get('cache-control')).toBe('no-store');
    const key = CreatedApiKey.parse(await createdKey.json());
    created.push(
      { PK: `COMPANY#${companyId}`, SK: `KEY#${key.keyId}` },
      { PK: `KEYHASH#${hashToken(key.secret)}`, SK: 'KEY' },
    );
    expect(key.secret).toMatch(/^at_[A-Za-z0-9_-]{43}$/);
    expect(key.prefix).toBe(`${key.secret.slice(0, 7)}…`);

    const listed = ApiKeyList.parse(await (await call('GET', '/keys', admin())).json());
    expect(listed.items.map((item) => item.keyId)).toEqual([key.keyId]);
    expect(JSON.stringify(listed)).not.toContain(key.secret);

    const exchanged = await call('POST', '/auth/token', { headers: { 'x-api-key': key.secret } });
    expect(exchanged.status).toBe(200);
    expect(exchanged.headers.get('cache-control')).toBe('no-store');
    const { accessToken, expiresIn } = TokenResponse.parse(await exchanged.json());
    expect(expiresIn).toBe(900);
    const claims = JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString());
    expect(claims).toMatchObject({ sub: `key:${key.keyId}`, companyId, role: 'system' });

    // El JWT de la llave no sirve en las rutas de las personas ni en las de admin.
    const bearer = { headers: { authorization: `Bearer ${accessToken}` } };
    for (const path of ['/me', '/team', '/keys']) {
      const response = await call('GET', path, bearer);
      expect(response.status, path).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'forbidden' });
    }

    expect((await call('DELETE', `/keys/${key.keyId}`, admin())).status).toBe(204);
    const revoked = await call('POST', '/auth/token', { headers: { 'x-api-key': key.secret } });
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toMatchObject({ code: 'invalid-api-key' });
  });

  it('POST /auth/token sin llave o con una inventada: 401 invalid-api-key', async () => {
    const attempts: Record<string, string>[] = [{}, { 'x-api-key': `at_${'x'.repeat(43)}` }];
    for (const headers of attempts) {
      const response = await call('POST', '/auth/token', { headers });
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: 'invalid-api-key' });
    }
  });

  it('un member no entra en equipo ni llaves: 403 forbidden', async () => {
    const member = await sign({ userId: 'u_member', companyId, role: 'member' });
    for (const [method, path] of [
      ['GET', '/team'],
      ['POST', '/team/invites'],
      ['GET', '/keys'],
      ['POST', '/keys'],
    ] as const) {
      const body = method === 'POST' ? {} : undefined;
      const response = await call(method, path, { cookie: `at_session=${member}`, body });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
  });
});
