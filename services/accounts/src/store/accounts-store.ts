// La tabla de accounts: el único sitio que conoce las claves (PK/SK) y DynamoDB. Cada tipo de ficha es
// una entidad de DynamoDB-Toolbox con su esquema: valida lo que se escribe y tipa lo que se lee.
// Diseño completo en docs/design (Modelo de datos · accounts).
import { MemberRole, PLANS } from '@answertrail/contracts';
import { HttpError, ifConditionHolds, retryOnConflict } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { StreamChange } from '@answertrail/contracts/bus';
import { Entity } from 'dynamodb-toolbox/entity';
import { EntityFormatter } from 'dynamodb-toolbox/entity/actions/format';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { ConditionCheck } from 'dynamodb-toolbox/entity/actions/transactCheck';
import { DeleteTransaction } from 'dynamodb-toolbox/entity/actions/transactDelete';
import { PutTransaction } from 'dynamodb-toolbox/entity/actions/transactPut';
import { execute, isTransactionCancelled } from 'dynamodb-toolbox/entity/actions/transactWrite';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { ScanCommand } from 'dynamodb-toolbox/table/actions/scan';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';
import { ulid } from 'ulid';

import type {
  AccountsChange,
  EmailRecord,
  InviteRecord,
  KeyRecord,
  RefreshRecord,
  UserRecord,
} from '../domain/types';

// Las claves salen de los datos: companyId "acme" se guarda como PK "COMPANY#acme", y al leer vuelve
// a ser "acme". Las SK fijas (PROFILE, EMAIL, REFRESH) se ponen solas y no se devuelven.
const pk = <P extends string>(name: P) => string().key().savedAs('PK').transform(prefix(name));
const fixedSk = <V extends string>(value: V) => string().key().savedAs('SK').const(value).hidden();
// En la tabla solo hay personas: `system` es el rol de un token de llave, nunca de un USER#.
const role = () => string().enum(...MemberRole.options);

/** ¿Se canceló la transacción porque falló la condición de la operación número `index`? */
const conditionFailed = (error: unknown, index: number) =>
  isTransactionCancelled(error) &&
  error.CancellationReasons?.[index]?.Code === 'ConditionalCheckFailed';

const accountsTable = (name?: string, documentClient?: DynamoDBDocumentClient) =>
  new Table({
    name,
    documentClient,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    // El nombre de la entidad se guarda en "type" (company, user…), como dice el diseño.
    entityAttributeSavedAs: 'type',
  });
type AccountsTable = ReturnType<typeof accountsTable>;

const userEntity = (table: AccountsTable) =>
  new Entity({
    name: 'user',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      userId: string().key().savedAs('SK').transform(prefix('USER')),
      email: string(),
      name: string(),
      role: role(),
      // Quién la quita: se apunta justo antes de borrarla, y el relay lo lee (fase 4).
      removedBy: string().optional(),
    }),
  });

// Los nombres de quien invita y de la empresa, para el correo (desde la fase 2).
const inviteEntity = (table: AccountsTable) =>
  new Entity({
    name: 'invite',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      email: string().key().savedAs('SK').transform(prefix('INVITE')),
      role: role(),
      invitedBy: string(),
      expiresAt: number(),
      invitedByName: string().optional(),
      companyName: string().optional(),
      // Quién la cancela (fase 4): aceptarla o que caduque no lo llevan.
      cancelledBy: string().optional(),
    }),
  });

// Una llave de API (A4): sin su secreto, solo su huella y su principio. Quién la creó y quién la
// borra (sus userId) son para el historial (fase 4).
const keyEntity = (table: AccountsTable) =>
  new Entity({
    name: 'key',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      keyId: string().key().savedAs('SK').transform(prefix('KEY')),
      name: string(),
      prefix: string(),
      hash: string(),
      createdAt: string(),
      createdBy: string().optional(),
      createdById: string().optional(),
      deletedBy: string().optional(),
    }),
  });

const userImage = userEntity(accountsTable()).build(EntityFormatter);
const inviteImage = inviteEntity(accountsTable()).build(EntityFormatter);
const keyImage = keyEntity(accountsTable()).build(EntityFormatter);

/** Un cambio crudo del stream → la persona o la invitación, leída con el esquema de la tabla. */
export function toAccountsChange({
  eventName,
  oldImage,
  newImage,
}: StreamChange): AccountsChange | undefined {
  // El atributo `type` lo pone Toolbox: dice de qué entidad es el ítem.
  const type = (newImage ?? oldImage)?.type;
  if (type === 'user') {
    const read = (image?: Record<string, unknown>) => image && userImage.format(image);
    return { kind: 'user', eventName, old: read(oldImage), new: read(newImage) };
  }
  if (type === 'invite') {
    const read = (image?: Record<string, unknown>) => image && inviteImage.format(image);
    return { kind: 'invite', eventName, old: read(oldImage), new: read(newImage) };
  }
  if (type === 'key') {
    const read = (image?: Record<string, unknown>) => {
      if (!image) return undefined;
      const key = keyImage.format(image);
      return { ...key, createdBy: key.createdBy ?? null };
    };
    return { kind: 'key', eventName, old: read(oldImage), new: read(newImage) };
  }
  return undefined;
}

export function createAccountsStore(doc: DynamoDBDocumentClient, tableName: string) {
  const table = accountsTable(tableName, doc);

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

  const User = userEntity(table);

  // El límite de personas del plan (de PlanChanged): sin límite es sin atributo; `planAt` es el
  // occurredAt del cambio que lo puso.
  const Limits = new Entity({
    name: 'limits',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      sk: fixedSk('LIMITS'),
      seatsLimit: number().optional(),
      planAt: string(),
    }),
  });

  // La de una persona lleva su userId; la de una invitación, no, y caduca con ella (TTL).
  const Email = new Entity({
    name: 'email',
    table,
    timestamps: false,
    schema: item({
      email: pk('EMAIL'),
      sk: fixedSk('EMAIL'),
      companyId: string(),
      userId: string().optional(),
      role: role(),
      expiresAt: number().optional(),
    }),
  });

  const Invite = inviteEntity(table);

  const Key = keyEntity(table);

  // La ficha de búsqueda por la huella de una llave (A3): de qué empresa es y qué llave.
  const KeyHash = new Entity({
    name: 'keyhash',
    table,
    timestamps: false,
    schema: item({
      hash: pk('KEYHASH'),
      sk: fixedSk('KEY'),
      companyId: string(),
      keyId: string(),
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
      if (!Item) return undefined;
      const { companyId, userId, role, expiresAt = 0 } = Item;
      return userId
        ? { kind: 'user', companyId, userId }
        : { kind: 'invite', companyId, role, expiresAt };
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

    /** A2: las personas y las invitaciones de la empresa, en una sola consulta. */
    async getSeatLimit(companyId: string): Promise<number | null> {
      const { Item } = await Limits.build(GetItemCommand).key({ companyId }).send();
      return Item ? (Item.seatsLimit ?? null) : PLANS.free.seats;
    },

    /** Guarda el límite de un PlanChanged, salvo que ya haya uno más nuevo. false si no. */
    saveSeatLimit: (companyId: string, limit: number | null, planAt: string) =>
      ifConditionHolds(
        Limits.build(PutItemCommand)
          .item({ companyId, seatsLimit: limit ?? undefined, planAt })
          .options({
            condition: {
              or: [
                { attr: 'planAt', exists: false },
                { attr: 'planAt', lte: planAt },
              ],
            },
          })
          .send(),
      ),

    async listTeam(companyId: string) {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(User, Invite)
        .query({ partition: `COMPANY#${companyId}` })
        .options({ showEntityAttr: true, maxPages: Infinity })
        .send();
      const users: UserRecord[] = [];
      const invites: InviteRecord[] = [];
      for (const { entity, ...found } of Items) {
        if (entity === 'user') users.push(found as UserRecord);
        else invites.push(found as InviteRecord);
      }
      return { users, invites };
    },

    /**
     * La invitación y su ficha de email, en una transacción. La ficha solo se escribe si el email
     * está libre o era una invitación ya caducada (el TTL tarda en borrarla).
     */
    async createInvite(invite: InviteRecord, nowSeconds: number): Promise<boolean> {
      const { companyId, email, role, expiresAt } = invite;
      try {
        await retryOnConflict(() =>
          execute(
            Invite.build(PutTransaction).item(invite),
            Email.build(PutTransaction)
              .item({ email, companyId, role, expiresAt })
              .options({
                condition: {
                  or: [
                    { attr: 'email', exists: false },
                    {
                      and: [
                        { attr: 'userId', exists: false },
                        { attr: 'expiresAt', lt: nowSeconds },
                      ],
                    },
                  ],
                },
              }),
          ),
        );
        return true;
      } catch (error) {
        if (conditionFailed(error, 1)) return false;
        throw error;
      }
    },

    /**
     * Acepta la invitación en una transacción: borra INVITE#, crea el USER# y reescribe la ficha de
     * email como de una persona (sin expiresAt, así el TTL ya no la toca). Si la invitación ya no
     * está, alguien la está cancelando (lleva cancelledBy) o la ficha ya no es una invitación de esta
     * empresa, no cambia nada.
     */
    async acceptInvite(
      invite: { companyId: string; email: string; role: UserRecord['role']; expiresAt: number },
      name: string,
    ): Promise<UserRecord | undefined> {
      const { companyId, email, role, expiresAt } = invite;
      const user: UserRecord = { companyId, userId: `u_${ulid()}`, email, name, role };
      try {
        await retryOnConflict(() =>
          execute(
            Invite.build(DeleteTransaction)
              .key({ companyId, email })
              .options({
                condition: {
                  and: [
                    { attr: 'email', exists: true },
                    { attr: 'cancelledBy', exists: false },
                  ],
                },
              }),
            User.build(PutTransaction).item(user),
            // La ficha tiene que ser aún la invitación que se leyó: si el admin la cambió (otro rol,
            // otra fecha), no se acepta con lo viejo.
            Email.build(PutTransaction)
              .item({ email, companyId, userId: user.userId, role })
              .options({
                condition: {
                  and: [
                    { attr: 'companyId', eq: companyId },
                    { attr: 'userId', exists: false },
                    { attr: 'role', eq: role },
                    { attr: 'expiresAt', eq: expiresAt },
                  ],
                },
              }),
          ),
        );
        return user;
      } catch (error) {
        if (conditionFailed(error, 0) || conditionFailed(error, 2)) return undefined;
        throw error;
      }
    },

    /**
     * Cancela una invitación. Primero su ficha de email, solo si aún es una invitación de esta
     * empresa (pudo caducar y ser ahora de otra); después el INVITE#, solo si la última marca es de
     * quien cancela: si otro admin la marcó después, la cancelación es la suya. Si se corta entre
     * medias, el admin la sigue viendo y la vuelve a cancelar (o la invita de nuevo).
     */
    async deleteInvite(companyId: string, email: string, cancelledBy: string): Promise<boolean> {
      // Quién la cancela, en la ficha antes de borrarla: el relay lo lee de la imagen vieja.
      await ifConditionHolds(
        Invite.build(UpdateItemCommand)
          .item({ companyId, email, cancelledBy })
          .options({ condition: { attr: 'email', exists: true } })
          .send(),
      );
      await ifConditionHolds(
        Email.build(DeleteItemCommand)
          .key({ email })
          .options({
            condition: {
              and: [
                { attr: 'companyId', eq: companyId },
                { attr: 'userId', exists: false },
              ],
            },
          })
          .send(),
      );
      return ifConditionHolds(
        Invite.build(DeleteItemCommand)
          .key({ companyId, email })
          .options({ condition: { attr: 'cancelledBy', eq: cancelledBy } })
          .send(),
      );
    },

    /**
     * Quita a una persona: su USER# y su ficha de email, en una transacción que además comprueba que
     * quien quita sigue siendo admin. Dos admins que se quitan a la vez: la segunda transacción ve
     * que su autor ya no está y no quita a nadie.
     */
    async removeUser(
      companyId: string,
      userId: string,
      removedBy: string,
    ): Promise<'removed' | 'not-found' | 'not-admin'> {
      return retryOnConflict(async () => {
        const { Item } = await User.build(GetItemCommand).key({ companyId, userId }).send();
        if (!Item) return 'not-found';
        // Quién la quita, en la ficha antes de borrarla (fase 4). Si después la transacción no
        // borra (quien quita ya no es admin, u otro admin la marcó después: entonces la quita él),
        // la persona sigue y la marca se pisa la próxima vez.
        const marked = await ifConditionHolds(
          User.build(UpdateItemCommand)
            .item({ companyId, userId, removedBy })
            .options({ condition: { attr: 'userId', exists: true } })
            .send(),
        );
        if (!marked) return 'not-found';
        try {
          await execute(
            User.build(DeleteTransaction)
              .key({ companyId, userId })
              .options({ condition: { attr: 'removedBy', eq: removedBy } }),
            Email.build(DeleteTransaction)
              .key({ email: Item.email })
              .options({ condition: { attr: 'userId', eq: userId } }),
            User.build(ConditionCheck)
              .key({ companyId, userId: removedBy })
              .condition({ attr: 'role', eq: 'admin' }),
          );
          return 'removed';
        } catch (error) {
          if (conditionFailed(error, 2)) return 'not-admin';
          if (conditionFailed(error, 0)) return 'not-found';
          throw error; // un TransactionConflict lo reintenta retryOnConflict
        }
      });
    },

    /**
     * Todas las personas de todas las empresas: lo usa scripts/publish-users.sh una vez, para
     * publicar las que existían antes del relay. Un Scan: no es para el camino de cada petición.
     */
    async allUsers(): Promise<UserRecord[]> {
      const { Items = [] } = await table
        .build(ScanCommand)
        .entities(User)
        .options({ maxPages: Infinity })
        .send();
      return Items;
    },

    /** A4: las llaves de la empresa. */
    async listKeys(companyId: string): Promise<KeyRecord[]> {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Key)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'KEY#' } })
        .options({ maxPages: Infinity })
        .send();
      return Items.map((key) => ({ ...key, createdBy: key.createdBy ?? null }));
    },

    /** KEY# y KEYHASH# en una transacción: o las dos, o ninguna. */
    async createKey(key: Omit<KeyRecord, 'keyId'>): Promise<KeyRecord> {
      const record: KeyRecord = { ...key, keyId: `k_${ulid()}` };
      await retryOnConflict(() =>
        execute(
          Key.build(PutTransaction).item({
            ...record,
            createdBy: record.createdBy ?? undefined,
          }),
          KeyHash.build(PutTransaction)
            .item({ hash: key.hash, companyId: key.companyId, keyId: record.keyId })
            .options({ condition: { attr: 'hash', exists: false } }),
        ),
      );
      return record;
    },

    /** Borra KEY# y KEYHASH# en una transacción. false si la llave no es de esa empresa. */
    async deleteKey(companyId: string, keyId: string, deletedBy: string): Promise<boolean> {
      return retryOnConflict(async () => {
        const { Item } = await Key.build(GetItemCommand).key({ companyId, keyId }).send();
        if (!Item) return false;
        // Quién la borra, en la ficha antes de borrarla: el relay lo lee de la imagen vieja. Si
        // otro la marca después, el borrado es el suyo.
        const marked = await ifConditionHolds(
          Key.build(UpdateItemCommand)
            .item({ companyId, keyId, deletedBy })
            .options({ condition: { attr: 'keyId', exists: true } })
            .send(),
        );
        if (!marked) return false;
        try {
          await execute(
            Key.build(DeleteTransaction)
              .key({ companyId, keyId })
              .options({ condition: { attr: 'deletedBy', eq: deletedBy } }),
            KeyHash.build(DeleteTransaction).key({ hash: Item.hash }),
          );
          return true;
        } catch (error) {
          if (conditionFailed(error, 0)) return false;
          throw error; // un TransactionConflict lo reintenta retryOnConflict
        }
      });
    },

    /** A3: de quién es esta huella de llave. */
    async findKey(hash: string): Promise<{ companyId: string; keyId: string } | undefined> {
      const { Item } = await KeyHash.build(GetItemCommand).key({ hash }).send();
      return Item && { companyId: Item.companyId, keyId: Item.keyId };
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
