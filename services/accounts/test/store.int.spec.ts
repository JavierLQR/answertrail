// Pruebas del almacén contra DynamoDB de verdad (LocalStack). Cada ejecución crea su propia tabla y
// la borra al terminar, así no depende de Terraform ni deja restos.
//   LOCALSTACK_URL=http://localhost:4567 npm run test:int -w services/accounts
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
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
    await expect(store.getEmail('ana@acme.com')).resolves.toEqual({ companyId: 'acme', userId });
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
    const raw = async (PK: string, SK: string) =>
      (await doc.send(new GetCommand({ TableName: tableName, Key: { PK, SK } }))).Item;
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

  it('deleteRefresh se puede repetir', async () => {
    await store.saveRefresh('gone', record);
    await store.deleteRefresh('gone');
    await expect(store.deleteRefresh('gone')).resolves.toBeUndefined();
    await expect(store.getRefresh('gone')).resolves.toBeUndefined();
  });
});
