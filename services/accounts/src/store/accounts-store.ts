// La tabla de accounts: el único sitio que conoce las claves (PK/SK) y DynamoDB. Cada tipo de ficha es
// una entidad de DynamoDB-Toolbox con su esquema: valida lo que se escribe y tipa lo que se lee.
// Diseño completo en docs/design (Modelo de datos · accounts).
import { Role } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { DeleteTransaction } from 'dynamodb-toolbox/entity/actions/transactDelete';
import { PutTransaction } from 'dynamodb-toolbox/entity/actions/transactPut';
import { execute, isTransactionCancelled } from 'dynamodb-toolbox/entity/actions/transactWrite';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';
import { ulid } from 'ulid';

import type { EmailRecord, RefreshRecord, UserRecord } from '../domain/types';

// Las claves salen de los datos: companyId "acme" se guarda como PK "COMPANY#acme", y al leer vuelve
// a ser "acme". Las SK fijas (PROFILE, EMAIL, REFRESH) se ponen solas y no se devuelven.
const pk = <P extends string>(name: P) => string().key().savedAs('PK').transform(prefix(name));
const fixedSk = <V extends string>(value: V) => string().key().savedAs('SK').const(value).hidden();
const role = () => string().enum(...Role.options);

/** ¿Se canceló la transacción porque falló la condición de la operación número `index`? */
const conditionFailed = (error: unknown, index: number) =>
  isTransactionCancelled(error) &&
  error.CancellationReasons?.[index]?.Code === 'ConditionalCheckFailed';

export function createAccountsStore(doc: DynamoDBDocumentClient, tableName: string) {
  const table = new Table({
    name: tableName,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    documentClient: doc,
    // El nombre de la entidad se guarda en "type" (company, user…), como dice el diseño.
    entityAttributeSavedAs: 'type',
  });

  const Company = new Entity({
    name: 'company',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      sk: fixedSk('PROFILE'),
      name: string(),
      createdAt: string(),
    }),
  });

  const User = new Entity({
    name: 'user',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      userId: string().key().savedAs('SK').transform(prefix('USER')),
      email: string(),
      name: string(),
      role: role(),
    }),
  });

  const Email = new Entity({
    name: 'email',
    table,
    timestamps: false,
    schema: item({
      email: pk('EMAIL'),
      sk: fixedSk('EMAIL'),
      companyId: string(),
      userId: string(),
      role: role(),
    }),
  });

  const Refresh = new Entity({
    name: 'refresh',
    table,
    timestamps: false,
    schema: item({
      hash: pk('REFRESH'),
      sk: fixedSk('REFRESH'),
      companyId: string(),
      userId: string(),
      expiresAt: number(),
    }),
  });

  return {
    async getEmail(email: string): Promise<EmailRecord | undefined> {
      const { Item } = await Email.build(GetItemCommand).key({ email }).send();
      return Item && { companyId: Item.companyId, userId: Item.userId };
    },

    async getUser(companyId: string, userId: string): Promise<UserRecord | undefined> {
      return (await User.build(GetItemCommand).key({ companyId, userId }).send()).Item;
    },

    /** El usuario y el nombre de su empresa: dos lecturas a la vez. */
    async getUserWithCompany(companyId: string, userId: string) {
      const [user, company] = await Promise.all([
        User.build(GetItemCommand).key({ companyId, userId }).send(),
        Company.build(GetItemCommand).key({ companyId }).send(),
      ]);
      if (!user.Item || !company.Item) return undefined;
      return { user: user.Item, companyName: company.Item.name };
    },

    async saveRefresh(hash: string, record: RefreshRecord): Promise<void> {
      await Refresh.build(PutItemCommand)
        .item({ hash, ...record })
        .send();
    },

    async getRefresh(hash: string): Promise<RefreshRecord | undefined> {
      const { Item } = await Refresh.build(GetItemCommand).key({ hash }).send();
      return Item && { companyId: Item.companyId, userId: Item.userId, expiresAt: Item.expiresAt };
    },

    /**
     * Cambia el refresh viejo por el nuevo en una transacción: borrar el viejo exige que exista. Si
     * otra petición ya lo usó, falla esa condición y devuelve false. Cualquier otro fallo se relanza.
     */
    async rotateRefresh(oldHash: string, newHash: string, record: RefreshRecord): Promise<boolean> {
      try {
        await execute(
          Refresh.build(DeleteTransaction)
            .key({ hash: oldHash })
            .options({ condition: { attr: 'hash', exists: true } }),
          Refresh.build(PutTransaction).item({ hash: newHash, ...record }),
        );
        return true;
      } catch (error) {
        if (conditionFailed(error, 0)) return false;
        throw error;
      }
    },

    async deleteRefresh(hash: string): Promise<void> {
      await Refresh.build(DeleteItemCommand).key({ hash }).send();
    },

    /**
     * Da de alta una empresa con su primer admin, en una transacción: o se crean la empresa, el
     * usuario y la ficha de su email, o nada. La empresa y el email no pueden existir ya.
     */
    async createCompany(input: {
      companyId: string;
      companyName: string;
      adminEmail: string;
      adminName: string;
    }): Promise<{ userId: string }> {
      const { companyId } = input;
      const email = input.adminEmail.toLowerCase();
      const userId = `u_${ulid()}`;
      try {
        await execute(
          Company.build(PutTransaction)
            .item({ companyId, name: input.companyName, createdAt: new Date().toISOString() })
            .options({ condition: { attr: 'companyId', exists: false } }),
          User.build(PutTransaction).item({
            companyId,
            userId,
            email,
            name: input.adminName,
            role: 'admin',
          }),
          Email.build(PutTransaction)
            .item({ email, companyId, userId, role: 'admin' })
            .options({ condition: { attr: 'email', exists: false } }),
        );
      } catch (error) {
        if (conditionFailed(error, 0)) {
          throw new HttpError(409, 'company-exists', 'Esa empresa ya existe');
        }
        if (conditionFailed(error, 2)) {
          throw new HttpError(409, 'email-taken', 'Ese email ya tiene cuenta');
        }
        throw error;
      }
      return { userId };
    },
  };
}
