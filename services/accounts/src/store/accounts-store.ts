// La tabla de accounts: el único sitio que conoce las claves (PK/SK) y el SDK de DynamoDB.
// Diseño completo en docs/design (Modelo de datos · accounts).
import { HttpError } from '@answertrail/lambda';
import {
  BatchGetCommand,
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';

import type { EmailRecord, RefreshRecord, UserRecord } from '../domain/types';

const companyKey = (companyId: string) => ({ PK: `COMPANY#${companyId}`, SK: 'PROFILE' });
const userKey = (companyId: string, userId: string) => ({
  PK: `COMPANY#${companyId}`,
  SK: `USER#${userId}`,
});
const emailKey = (email: string) => ({ PK: `EMAIL#${email}`, SK: 'EMAIL' });
const refreshKey = (hash: string) => ({ PK: `REFRESH#${hash}`, SK: 'REFRESH' });

type Item = Record<string, unknown>;

/** Qué condiciones fallaron en una transacción cancelada (o null si el error es otro). */
function cancelledConditions(error: unknown): boolean[] | null {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return null;
  const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
  return (reasons ?? []).map((reason) => reason.Code === 'ConditionalCheckFailed');
}

export function createAccountsStore(doc: DynamoDBDocumentClient, tableName: string) {
  const get = async (key: Item) =>
    (await doc.send(new GetCommand({ TableName: tableName, Key: key }))).Item;

  const toUser = (companyId: string, userId: string, item: Item): UserRecord => ({
    companyId,
    userId,
    email: item.email as string,
    name: item.name as string,
    role: item.role as UserRecord['role'],
  });

  const refreshItem = (hash: string, record: RefreshRecord) => ({
    ...refreshKey(hash),
    type: 'refresh',
    ...record,
  });

  return {
    async getEmail(email: string): Promise<EmailRecord | undefined> {
      const item = await get(emailKey(email));
      return item && { companyId: item.companyId as string, userId: item.userId as string };
    },

    async getUser(companyId: string, userId: string): Promise<UserRecord | undefined> {
      const item = await get(userKey(companyId, userId));
      return item && toUser(companyId, userId, item);
    },

    /** El usuario y el nombre de su empresa en una sola lectura (BatchGet). */
    async getUserWithCompany(companyId: string, userId: string) {
      const { Responses } = await doc.send(
        new BatchGetCommand({
          RequestItems: {
            [tableName]: { Keys: [userKey(companyId, userId), companyKey(companyId)] },
          },
        }),
      );
      const items = Responses?.[tableName] ?? [];
      const user = items.find((item) => item.SK === `USER#${userId}`);
      const company = items.find((item) => item.SK === 'PROFILE');
      if (!user || !company) return undefined;
      return { user: toUser(companyId, userId, user), companyName: company.name as string };
    },

    async saveRefresh(hash: string, record: RefreshRecord): Promise<void> {
      await doc.send(new PutCommand({ TableName: tableName, Item: refreshItem(hash, record) }));
    },

    async getRefresh(hash: string): Promise<RefreshRecord | undefined> {
      const item = await get(refreshKey(hash));
      return (
        item && {
          companyId: item.companyId as string,
          userId: item.userId as string,
          expiresAt: item.expiresAt as number,
        }
      );
    },

    /**
     * Cambia el refresh viejo por el nuevo en una transacción: borrar el viejo exige que exista. Si
     * otra petición ya lo usó, la transacción se cancela y devuelve false.
     */
    async rotateRefresh(oldHash: string, newHash: string, record: RefreshRecord): Promise<boolean> {
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Delete: {
                  TableName: tableName,
                  Key: refreshKey(oldHash),
                  ConditionExpression: 'attribute_exists(PK)',
                },
              },
              { Put: { TableName: tableName, Item: refreshItem(newHash, record) } },
            ],
          }),
        );
        return true;
      } catch (error) {
        if (cancelledConditions(error)) return false;
        throw error;
      }
    },

    async deleteRefresh(hash: string): Promise<void> {
      await doc.send(new DeleteCommand({ TableName: tableName, Key: refreshKey(hash) }));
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
      const email = input.adminEmail.toLowerCase();
      const userId = `u_${ulid()}`;
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    ...companyKey(input.companyId),
                    type: 'company',
                    name: input.companyName,
                    createdAt: new Date().toISOString(),
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    ...userKey(input.companyId, userId),
                    type: 'user',
                    email,
                    name: input.adminName,
                    role: 'admin',
                  },
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    ...emailKey(email),
                    type: 'email',
                    companyId: input.companyId,
                    userId,
                    role: 'admin',
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
            ],
          }),
        );
      } catch (error) {
        const failed = cancelledConditions(error);
        if (failed?.[0]) throw new HttpError(409, 'company-exists', 'Esa empresa ya existe');
        if (failed?.[2]) throw new HttpError(409, 'email-taken', 'Ese email ya tiene cuenta');
        throw error;
      }
      return { userId };
    },
  };
}
