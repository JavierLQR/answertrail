// Pruebas del almacén contra DynamoDB de verdad (LocalStack). Cada ejecución crea su propia tabla y
// la borra al terminar, así no depende de Terraform ni deja restos.
//   LOCALSTACK_URL=http://localhost:4567 npm run test:int -w services/accounts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  TransactionCanceledException,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAccountsStore } from '../src/store/accounts-store';

const endpoint = process.env.LOCALSTACK_URL;
if (!endpoint) throw new Error('Falta LOCALSTACK_URL (por ejemplo http://localhost:4567)');

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
const doc = DynamoDBDocumentClient.from(client);
const tableName = `answertrail-accounts-it-${Date.now()}`;
const store = createAccountsStore(doc, tableName);

// Caduca en 2033: el TTL de LocalStack no lo borra a mitad de la prueba.
const record = { companyId: 'acme', userId: 'u_x', expiresAt: 2_000_000_000 };

/** Un ítem tal cual está en la tabla. */
const raw = async (PK: string, SK: string) =>
  (await doc.send(new GetCommand({ TableName: tableName, Key: { PK, SK } }))).Item;

/**
 * Un cliente de DynamoDB que cancela la primera transacción con TransactionConflict (lo que hace
 * DynamoDB cuando dos chocan a la vez) y deja pasar todo lo demás.
 */
function conflictOnce(): DynamoDBDocumentClient {
  let failed = false;
  return new Proxy(doc, {
    get(target, property, receiver) {
      if (property !== 'send') return Reflect.get(target, property, receiver);
      return async (command: { constructor: { name: string } }) => {
        if (!failed && command.constructor.name === 'TransactWriteCommand') {
          failed = true;
          throw new TransactionCanceledException({
            message: 'Transaction cancelled',
            $metadata: {},
            CancellationReasons: [{ Code: 'TransactionConflict' }, { Code: 'None' }],
          });
        }
        return target.send(command as never);
      };
    },
  });
}

/** Apunta `field = by` en un ítem, como la marca de quien borra (fase 4), sin borrar aún. */
const mark = (Key: Record<string, unknown>, field: string, by: string) =>
  doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key,
      UpdateExpression: 'SET #field = :by',
      ExpressionAttributeNames: { '#field': field },
      ExpressionAttributeValues: { ':by': by },
    }),
  );

/**
 * Un cliente con otro admin que marca justo después que nosotros (fase 4): su marca pisa la nuestra
 * antes de que borremos, así que el borrado tiene que ser el suyo, no el nuestro.
 */
function markedAgainBy(field: string, other: string): DynamoDBDocumentClient {
  return new Proxy(doc, {
    get(target, property, receiver) {
      if (property !== 'send') return Reflect.get(target, property, receiver);
      return async (command: { constructor: { name: string }; input: { Key?: object } }) => {
        const result = await target.send(command as never);
        const isMark =
          command.constructor.name === 'UpdateCommand' &&
          JSON.stringify(command.input).includes(field);
        if (isMark) await mark(command.input.Key as Record<string, unknown>, field, other);
        return result;
      };
    },
  });
}

/** Una invitación vigente hasta 2033 a `email` en `companyId`. */
const invitation = (companyId: string, email: string, role: 'admin' | 'member' = 'member') => ({
  companyId,
  email,
  role,
  invitedBy: 'u_1',
  expiresAt: 2_000_000_000,
});

beforeAll(async () => {
  await client.send(
    new CreateTableCommand({
      TableName: tableName,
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
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
});

afterAll(async () => {
  await client.send(new DeleteTableCommand({ TableName: tableName }));
});

describe('el almacén de accounts', () => {
  it('createCompany crea empresa, admin y ficha de email en minúsculas', async () => {
    const { userId } = await store.createCompany({
      companyId: 'acme',
      companyName: 'Acme',
      adminEmail: 'Ana@Acme.com',
      adminName: 'Ana',
    });
    expect(userId).toMatch(/^u_[0-9A-HJKMNP-TV-Z]{26}$/);
    await expect(store.getEmail('ana@acme.com')).resolves.toEqual({
      kind: 'user',
      companyId: 'acme',
      userId,
    });
    await expect(store.getUserWithCompany('acme', userId)).resolves.toEqual({
      user: { companyId: 'acme', userId, email: 'ana@acme.com', name: 'Ana', role: 'admin' },
      companyName: 'Acme',
    });
  });

  it('un email repetido: 409 email-taken, sin dejar la segunda empresa a medias', async () => {
    const first = { companyName: 'Gamma', adminEmail: 'dup@gamma.com', adminName: 'Gema' };
    await store.createCompany({ companyId: 'gamma', ...first });
    await expect(
      store.createCompany({ companyId: 'beta', ...first, companyName: 'Beta' }),
    ).rejects.toMatchObject({ status: 409, code: 'email-taken' });
    const profile = await doc.send(
      new GetCommand({ TableName: tableName, Key: { PK: 'COMPANY#beta', SK: 'PROFILE' } }),
    );
    expect(profile.Item).toBeUndefined();
  });

  it('rotateRefresh: el viejo desaparece y el nuevo existe', async () => {
    await store.saveRefresh('old-1', record);
    await expect(store.rotateRefresh('old-1', 'new-1', record)).resolves.toBe(true);
    await expect(store.getRefresh('old-1')).resolves.toBeUndefined();
    await expect(store.getRefresh('new-1')).resolves.toEqual(record);
  });

  it('rotateRefresh dos veces con el mismo token viejo: la segunda devuelve false', async () => {
    await store.saveRefresh('old-2', record);
    await expect(store.rotateRefresh('old-2', 'new-2a', record)).resolves.toBe(true);
    await expect(store.rotateRefresh('old-2', 'new-2b', record)).resolves.toBe(false);
    await expect(store.getRefresh('new-2b')).resolves.toBeUndefined();
  });

  it('las fichas guardan lo del diseño y nada más: claves, type y sus datos', async () => {
    // Así las fichas que ya existen se siguen leyendo, y las nuevas son iguales a las de antes.
    const { userId } = await store.createCompany({
      companyId: 'delta',
      companyName: 'Delta',
      adminEmail: 'dora@delta.com',
      adminName: 'Dora',
    });
    await store.saveRefresh('shape', record);
    expect(await raw('COMPANY#delta', 'PROFILE')).toEqual({
      PK: 'COMPANY#delta',
      SK: 'PROFILE',
      type: 'company',
      name: 'Delta',
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(await raw('COMPANY#delta', `USER#${userId}`)).toEqual({
      PK: 'COMPANY#delta',
      SK: `USER#${userId}`,
      type: 'user',
      email: 'dora@delta.com',
      name: 'Dora',
      role: 'admin',
    });
    expect(await raw('EMAIL#dora@delta.com', 'EMAIL')).toEqual({
      PK: 'EMAIL#dora@delta.com',
      SK: 'EMAIL',
      type: 'email',
      companyId: 'delta',
      userId,
      role: 'admin',
    });
    expect(await raw('REFRESH#shape', 'REFRESH')).toEqual({
      PK: 'REFRESH#shape',
      SK: 'REFRESH',
      type: 'refresh',
      ...record,
    });
  });

  it('invitar: INVITE# y la ficha EMAIL# de invitado con su TTL; el email de alguien, false', async () => {
    const eva = invitation('acme', 'eva@acme.com');
    await expect(store.createInvite(eva, 1_900_000_000)).resolves.toBe(true);
    expect(await raw('COMPANY#acme', 'INVITE#eva@acme.com')).toEqual({
      PK: 'COMPANY#acme',
      SK: 'INVITE#eva@acme.com',
      type: 'invite',
      role: 'member',
      invitedBy: 'u_1',
      expiresAt: 2_000_000_000,
    });
    await expect(store.getEmail('eva@acme.com')).resolves.toEqual({
      kind: 'invite',
      companyId: 'acme',
      role: 'member',
      expiresAt: 2_000_000_000,
    });
    // Vigente: ni otra empresa ni la misma la pueden repetir; tampoco el email de una persona.
    await expect(store.createInvite({ ...eva, companyId: 'gamma' }, 1_900_000_000)).resolves.toBe(
      false,
    );
    await expect(store.createInvite({ ...eva, role: 'admin' }, 1_900_000_000)).resolves.toBe(false);
    await expect(
      store.createInvite(invitation('acme', 'ana@acme.com'), 1_900_000_000),
    ).resolves.toBe(false);
    const team = await store.listTeam('acme');
    expect(team.invites).toEqual([eva]);
    expect(team.users.map((user) => user.email)).toEqual(['ana@acme.com']);
  });

  it('una invitación caducada se puede repetir, también desde otra empresa', async () => {
    const old = { ...invitation('acme', 'old@acme.com'), expiresAt: 1_000 };
    await expect(store.createInvite(old, 0)).resolves.toBe(true);
    await expect(store.createInvite(invitation('gamma', 'old@acme.com'), 2_000)).resolves.toBe(
      true,
    );
    await expect(store.getEmail('old@acme.com')).resolves.toMatchObject({ companyId: 'gamma' });
  });

  it('aceptar: borra INVITE#, crea el USER# y la ficha EMAIL# pasa a usuario, sin TTL', async () => {
    const zoe = invitation('zeta', 'zoe@zeta.com', 'admin');
    await store.createInvite(zoe, 0);
    const user = await store.acceptInvite(zoe, 'Zoe');
    expect(user).toEqual({
      companyId: 'zeta',
      userId: expect.stringMatching(/^u_[0-9A-HJKMNP-TV-Z]{26}$/),
      email: 'zoe@zeta.com',
      name: 'Zoe',
      role: 'admin',
    });
    expect(await raw('COMPANY#zeta', 'INVITE#zoe@zeta.com')).toBeUndefined();
    // Sin expiresAt: el TTL nunca borrará la ficha de una persona.
    expect(await raw('EMAIL#zoe@zeta.com', 'EMAIL')).toEqual({
      PK: 'EMAIL#zoe@zeta.com',
      SK: 'EMAIL',
      type: 'email',
      companyId: 'zeta',
      userId: user?.userId,
      role: 'admin',
    });
    // Otra pestaña que acepta a la vez ya no la encuentra.
    await expect(store.acceptInvite(zoe, 'Zoe')).resolves.toBeUndefined();
  });

  it('cancelar: borra INVITE# y su ficha; si el email ya es de otra empresa, solo el INVITE#', async () => {
    await store.createInvite(invitation('acme', 'leo@acme.com'), 0);
    await expect(store.deleteInvite('acme', 'leo@acme.com', 'u_1')).resolves.toBe(true);
    expect(await raw('COMPANY#acme', 'INVITE#leo@acme.com')).toBeUndefined();
    expect(await raw('EMAIL#leo@acme.com', 'EMAIL')).toBeUndefined();
    await expect(store.deleteInvite('acme', 'leo@acme.com', 'u_1')).resolves.toBe(false);

    // old@acme.com: Acme la invitó, caducó, y ahora es una invitación de Gamma.
    await expect(store.deleteInvite('acme', 'old@acme.com', 'u_1')).resolves.toBe(true);
    expect(await raw('COMPANY#acme', 'INVITE#old@acme.com')).toBeUndefined();
    await expect(store.getEmail('old@acme.com')).resolves.toMatchObject({ companyId: 'gamma' });
  });

  it('quitar a alguien: borra su USER# y su ficha EMAIL#; repetido o desde otra empresa, false', async () => {
    const { userId: admin } = await store.createCompany({
      companyId: 'omega',
      companyName: 'Omega',
      adminEmail: 'olga@omega.com',
      adminName: 'Olga',
    });
    const oli = invitation('omega', 'oli@omega.com');
    await store.createInvite(oli, 0);
    const user = await store.acceptInvite(oli, 'Oli');
    const userId = user?.userId ?? '';
    await expect(store.removeUser('acme', userId, admin)).resolves.toBe('not-found');
    await expect(store.removeUser('omega', userId, admin)).resolves.toBe('removed');
    expect(await raw('COMPANY#omega', `USER#${userId}`)).toBeUndefined();
    expect(await raw('EMAIL#oli@omega.com', 'EMAIL')).toBeUndefined();
    await expect(store.removeUser('omega', userId, admin)).resolves.toBe('not-found');
  });

  it('una llave: KEY# y KEYHASH# se escriben juntas, y se lista solo en su empresa', async () => {
    const key = await store.createKey({
      companyId: 'acme',
      name: 'ERP',
      prefix: 'at_ab12…',
      hash: 'hash-erp',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
    });
    expect(key.keyId).toMatch(/^k_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(await raw('COMPANY#acme', `KEY#${key.keyId}`)).toEqual({
      PK: 'COMPANY#acme',
      SK: `KEY#${key.keyId}`,
      type: 'key',
      name: 'ERP',
      prefix: 'at_ab12…',
      hash: 'hash-erp',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
    });
    expect(await raw('KEYHASH#hash-erp', 'KEY')).toEqual({
      PK: 'KEYHASH#hash-erp',
      SK: 'KEY',
      type: 'keyhash',
      companyId: 'acme',
      keyId: key.keyId,
    });
    await expect(store.findKey('hash-erp')).resolves.toEqual({
      companyId: 'acme',
      keyId: key.keyId,
    });
    await expect(store.listKeys('acme')).resolves.toEqual([key]);
    await expect(store.listKeys('gamma')).resolves.toEqual([]);
    // Las llaves no salen en el equipo, aunque compartan partición.
    expect((await store.listTeam('acme')).users.map((user) => user.email)).toEqual([
      'ana@acme.com',
    ]);
  });

  it('borrar una llave quita las dos fichas; desde otra empresa, false y sigue', async () => {
    const key = await store.createKey({
      companyId: 'acme',
      name: 'Compras',
      prefix: 'at_cd34…',
      hash: 'hash-compras',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: null,
    });
    await expect(store.deleteKey('gamma', key.keyId, 'u_1')).resolves.toBe(false);
    await expect(store.findKey('hash-compras')).resolves.toBeDefined();
    await expect(store.deleteKey('acme', key.keyId, 'u_1')).resolves.toBe(true);
    expect(await raw('COMPANY#acme', `KEY#${key.keyId}`)).toBeUndefined();
    await expect(store.findKey('hash-compras')).resolves.toBeUndefined();
    await expect(store.deleteKey('acme', key.keyId, 'u_1')).resolves.toBe(false);
  });

  it('aceptar: si la invitación cambió entre leerla y aceptarla (rol o fecha), no se acepta', async () => {
    const pia = invitation('kappa', 'pia@kappa.com', 'member');
    await store.createInvite(pia, 0);
    await expect(store.acceptInvite({ ...pia, role: 'admin' }, 'Pía')).resolves.toBeUndefined();
    await expect(
      store.acceptInvite({ ...pia, expiresAt: pia.expiresAt + 1 }, 'Pía'),
    ).resolves.toBeUndefined();
    expect(await raw('COMPANY#kappa', 'INVITE#pia@kappa.com')).toBeDefined();
    await expect(store.acceptInvite(pia, 'Pía')).resolves.toMatchObject({ role: 'member' });
  });

  it('quitar exige que quien quita siga siendo admin: dos admins a la vez, queda uno', async () => {
    const { userId: first } = await store.createCompany({
      companyId: 'lambda',
      companyName: 'Lambda',
      adminEmail: 'lia@lambda.com',
      adminName: 'Lía',
    });
    const leo = invitation('lambda', 'leo@lambda.com', 'admin');
    await store.createInvite(leo, 0);
    const second = (await store.acceptInvite(leo, 'Leo'))?.userId ?? '';
    // Un member no quita a nadie.
    const mia = invitation('lambda', 'mia@lambda.com', 'member');
    await store.createInvite(mia, 0);
    const member = (await store.acceptInvite(mia, 'Mía'))?.userId ?? '';
    await expect(store.removeUser('lambda', second, member)).resolves.toBe('not-admin');

    const outcomes = await Promise.all([
      store.removeUser('lambda', second, first),
      store.removeUser('lambda', first, second),
    ]);
    expect(outcomes.filter((outcome) => outcome === 'removed')).toHaveLength(1);
    const team = await store.listTeam('lambda');
    expect(team.users.filter((user) => user.role === 'admin')).toHaveLength(1);
  });

  it('un choque con otra transacción (TransactionConflict) se reintenta en vez de fallar', async () => {
    const flaky = () => createAccountsStore(conflictOnce(), tableName);
    const { userId: admin } = await store.createCompany({
      companyId: 'mu',
      companyName: 'Mu',
      adminEmail: 'max@mu.com',
      adminName: 'Max',
    });
    const cris = invitation('mu', 'cris@mu.com');
    await expect(flaky().createInvite(cris, 0)).resolves.toBe(true);
    const user = await flaky().acceptInvite(cris, 'Cris');
    expect(user).toMatchObject({ email: 'cris@mu.com' });
    await expect(flaky().removeUser('mu', user?.userId ?? '', admin)).resolves.toBe('removed');
    const key = await flaky().createKey({
      companyId: 'mu',
      name: 'ERP',
      prefix: 'at_mu12…',
      hash: 'hash-mu',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Max',
    });
    await expect(flaky().deleteKey('mu', key.keyId, 'u_1')).resolves.toBe(true);
  });

  it('allUsers: todas las personas de todas las empresas (para publicar las de antes del relay)', async () => {
    const everyone = await store.allUsers();
    const emails = everyone.map((user) => user.email);
    expect(emails).toEqual(expect.arrayContaining(['ana@acme.com', 'dora@delta.com']));
    // Solo personas: ni invitaciones, ni llaves, ni refresh.
    expect(everyone.every((user) => user.userId.startsWith('u_'))).toBe(true);
  });

  it('el límite de personas: sin PlanChanged, el de free; null es sin límite; uno más viejo no pisa', async () => {
    await expect(store.getSeatLimit('sitios')).resolves.toBe(1);
    await expect(store.saveSeatLimit('sitios', null, '2026-12-13T11:00:00.000Z')).resolves.toBe(
      true,
    );
    await expect(store.getSeatLimit('sitios')).resolves.toBeNull();
    // El reintento de un cambio anterior llega tarde: no cuenta.
    await expect(store.saveSeatLimit('sitios', 5, '2026-12-13T10:00:00.000Z')).resolves.toBe(false);
    await expect(store.getSeatLimit('sitios')).resolves.toBeNull();
    await expect(store.saveSeatLimit('sitios', 20, '2026-12-13T12:00:00.000Z')).resolves.toBe(true);
    await expect(store.getSeatLimit('sitios')).resolves.toBe(20);
  });

  it('la ficha del límite no se cuela en el equipo ni entre las personas', async () => {
    const before = await store.listTeam('acme');
    await store.saveSeatLimit('acme', 5, '2026-12-13T10:00:00.000Z');
    await expect(store.listTeam('acme')).resolves.toEqual(before);
    expect((await store.allUsers()).every((user) => user.userId.startsWith('u_'))).toBe(true);
  });

  it('fase 4: quitar, cancelar y borrar una llave apuntan quién justo antes de borrar', async () => {
    // Un cliente que apunta cada escritura: el actor tiene que llegar a la ficha antes del borrado
    // (el relay lo lee de la imagen vieja del stream).
    const writes: string[] = [];
    const recording = new Proxy(doc, {
      get(target, property, receiver) {
        if (property !== 'send') return Reflect.get(target, property, receiver);
        return (command: { constructor: { name: string }; input: unknown }) => {
          const name = command.constructor.name;
          if (name !== 'GetCommand') writes.push(`${name} ${JSON.stringify(command.input)}`);
          return target.send(command as never);
        };
      },
    });
    const watched = createAccountsStore(recording, tableName);
    const { userId: admin } = await store.createCompany({
      companyId: 'quien',
      companyName: 'Quién',
      adminEmail: 'ana@quien.com',
      adminName: 'Ana',
    });
    // Una persona más, una invitación y una llave.
    await store.createInvite(invitation('quien', 'leo@quien.com'), 1_000_000);
    const leo = await store.acceptInvite(invitation('quien', 'leo@quien.com'), 'Leo');
    await store.createInvite(invitation('quien', 'mia@quien.com'), 1_000_000);
    const key = await store.createKey({
      companyId: 'quien',
      name: 'ERP',
      prefix: 'at_x…',
      hash: 'hash-quien',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
      createdById: admin,
    });

    await expect(watched.removeUser('quien', leo!.userId, admin)).resolves.toBe('removed');
    await expect(watched.deleteInvite('quien', 'mia@quien.com', admin)).resolves.toBe(true);
    await expect(watched.deleteKey('quien', key.keyId, admin)).resolves.toBe(true);

    const marked = (field: string) =>
      writes.findIndex((write) => write.startsWith('UpdateCommand') && write.includes(field));
    const deleted = (sk: string) =>
      writes.findIndex((write) => !write.startsWith('UpdateCommand') && write.includes(sk));
    for (const [field, sk] of [
      ['removedBy', `USER#${leo!.userId}`],
      ['cancelledBy', 'INVITE#mia@quien.com'],
      ['deletedBy', `KEY#${key.keyId}`],
    ] as const) {
      expect(marked(field)).toBeGreaterThanOrEqual(0);
      expect(marked(field)).toBeLessThan(deleted(sk));
      expect(writes[marked(field)]).toContain(admin);
    }
  });

  it('fase 4: una invitación que alguien está cancelando ya no se acepta', async () => {
    await store.createCompany({
      companyId: 'cancela',
      companyName: 'Cancela',
      adminEmail: 'ana@cancela.com',
      adminName: 'Ana',
    });
    await store.createInvite(invitation('cancela', 'leo@cancela.com'), 1_000_000);
    // La marca de quien cancela ya está; su borrado, todavía no.
    await mark({ PK: 'COMPANY#cancela', SK: 'INVITE#leo@cancela.com' }, 'cancelledBy', 'u_ana');

    await expect(
      store.acceptInvite(invitation('cancela', 'leo@cancela.com'), 'Leo'),
    ).resolves.toBeUndefined();
    expect(await raw('COMPANY#cancela', 'INVITE#leo@cancela.com')).toBeDefined();
    expect(await raw('EMAIL#leo@cancela.com', 'EMAIL')).not.toHaveProperty('userId');
  });

  it('fase 4: si otro admin marca después, el borrado es suyo (quitar, cancelar, borrar una llave)', async () => {
    const { userId: admin } = await store.createCompany({
      companyId: 'dos',
      companyName: 'Dos',
      adminEmail: 'ana@dos.com',
      adminName: 'Ana',
    });
    await store.createInvite(invitation('dos', 'leo@dos.com'), 1_000_000);
    const leo = await store.acceptInvite(invitation('dos', 'leo@dos.com'), 'Leo');
    await store.createInvite(invitation('dos', 'mia@dos.com'), 1_000_000);
    const key = await store.createKey({
      companyId: 'dos',
      name: 'ERP',
      prefix: 'at_d…',
      hash: 'hash-dos',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
      createdById: admin,
    });
    const racing = (field: string) =>
      createAccountsStore(markedAgainBy(field, 'u_beto'), tableName);

    await expect(racing('removedBy').removeUser('dos', leo!.userId, admin)).resolves.toBe(
      'not-found',
    );
    await expect(racing('cancelledBy').deleteInvite('dos', 'mia@dos.com', admin)).resolves.toBe(
      false,
    );
    await expect(racing('deletedBy').deleteKey('dos', key.keyId, admin)).resolves.toBe(false);
    // Siguen ahí con la marca de Beto: el borrado que vale es el suyo.
    expect(await raw('COMPANY#dos', `USER#${leo!.userId}`)).toMatchObject({ removedBy: 'u_beto' });
    expect(await raw('COMPANY#dos', 'INVITE#mia@dos.com')).toMatchObject({ cancelledBy: 'u_beto' });
    expect(await raw('COMPANY#dos', `KEY#${key.keyId}`)).toMatchObject({ deletedBy: 'u_beto' });
  });

  it('deleteRefresh se puede repetir', async () => {
    await store.saveRefresh('gone', record);
    await store.deleteRefresh('gone');
    await expect(store.deleteRefresh('gone')).resolves.toBeUndefined();
    await expect(store.getRefresh('gone')).resolves.toBeUndefined();
  });
});
