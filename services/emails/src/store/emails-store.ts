// La tabla de emails: los contactos (su copia del equipo, de los eventos de accounts) y el registro
// de envíos. El único sitio que conoce las claves y DynamoDB (diseño · emails).
import { MemberRole } from '@answertrail/contracts';
import { ifConditionHolds, isConditionFailure } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { $remove, UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import type { Contact, SendRecord, SendStatus } from '../domain/types';

const STATUSES = ['SENDING', 'SENT', 'SANDBOX', 'SKIPPED', 'FAILED'] as const;
/** La lápida de un contacto quitado dura algo más de un año. */
const TOMBSTONE_TTL_SECONDS = 400 * 24 * 3600;

export function createEmailsStore(doc: DynamoDBDocumentClient, tableName: string) {
  const table = new Table({
    name: tableName,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    documentClient: doc,
    entityAttributeSavedAs: 'type',
  });

  // Quitar a alguien deja una lápida (removedAt, sin sus datos, con TTL): un UserJoined que llegue
  // tarde no lo vuelve a dar de alta. Los userId (ULID) no se reutilizan.
  const ContactItem = new Entity({
    name: 'contact',
    table,
    timestamps: false,
    schema: item({
      companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
      userId: string().key().savedAs('SK').transform(prefix('CONTACT')),
      email: string().optional(),
      name: string().optional(),
      role: string()
        .enum(...MemberRole.options)
        .optional(),
      unsubscribedAt: string().optional(),
      removedAt: string().optional(),
      expiresAt: number().optional(),
    }),
  });

  const Send = new Entity({
    name: 'send',
    table,
    timestamps: false,
    schema: item({
      companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
      eventId: string().key().savedAs('SK').transform(prefix('SEND')),
      template: string().enum(
        'invitation',
        'questionnaire-ready',
        'trial-ending',
        'payment-failed',
        'quota-warning',
      ),
      to: string(),
      status: string().enum(...STATUSES),
      reason: string().optional(),
      messageId: string().optional(),
      createdAt: string(),
      expiresAt: number(),
    }),
  });

  return {
    /**
     * Guarda (o pone al día) un contacto sin tocar su baja: un UserJoined repetido no la borra. A
     * una persona ya quitada no la vuelve a dar de alta.
     */
    async saveContact(contact: Omit<Contact, 'unsubscribedAt'>): Promise<void> {
      await ifConditionHolds(
        ContactItem.build(UpdateItemCommand)
          .item(contact)
          .options({ condition: { attr: 'removedAt', exists: false } })
          .send(),
      );
    },

    /** Deja la lápida: sin email ni nombre, y la borra el TTL en algo más de un año. */
    async removeContact(companyId: string, userId: string, removedAt: string): Promise<void> {
      await ContactItem.build(UpdateItemCommand)
        .item({
          companyId,
          userId,
          email: $remove(),
          name: $remove(),
          removedAt,
          expiresAt: Math.floor(Date.parse(removedAt) / 1000) + TOMBSTONE_TTL_SECONDS,
        })
        .send();
    },

    async getContact(companyId: string, userId: string): Promise<Contact | undefined> {
      const { Item } = await ContactItem.build(GetItemCommand).key({ companyId, userId }).send();
      if (!Item || Item.removedAt || !Item.email || !Item.name || !Item.role) return undefined;
      const { email, name, role, unsubscribedAt } = Item;
      return { companyId, userId, email, name, role, ...(unsubscribedAt && { unsubscribedAt }) };
    },

    async listAdmins(companyId: string): Promise<Contact[]> {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(ContactItem)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'CONTACT#' } })
        .options({ maxPages: Infinity })
        .send();
      return Items.flatMap(({ userId, email, name, role, unsubscribedAt, removedAt }) =>
        role === 'admin' && !removedAt && email && name
          ? [{ companyId, userId, email, name, role, ...(unsubscribedAt && { unsubscribedAt }) }]
          : [],
      );
    },

    /** Da de baja a un contacto de los correos opcionales. false si ya no es contacto. */
    unsubscribe(companyId: string, userId: string, at: string): Promise<boolean> {
      return ifConditionHolds(
        ContactItem.build(UpdateItemCommand)
          .item({ companyId, userId, unsubscribedAt: at })
          .options({ condition: { attr: 'userId', exists: true } })
          .send(),
      );
    },

    async claimSend(record: SendRecord, staleBefore: string): Promise<'claimed' | 'done' | 'busy'> {
      const { companyId, eventId } = record;
      try {
        await Send.build(PutItemCommand)
          .item(record)
          .options({
            condition: {
              or: [
                { attr: 'eventId', exists: false },
                {
                  and: [
                    { attr: 'status', eq: 'SENDING' },
                    { attr: 'createdAt', lt: staleBefore },
                  ],
                },
              ],
            },
          })
          .send();
        return 'claimed';
      } catch (error) {
        if (!isConditionFailure(error)) throw error;
      }
      const { Item } = await Send.build(GetItemCommand)
        .key({ companyId, eventId })
        .options({ consistent: true })
        .send();
      // Sin ítem: quien la tenía la acaba de soltar; que se reintente (no es un "ya está").
      return !Item || Item.status === 'SENDING' ? 'busy' : 'done';
    },

    async finishSend(
      companyId: string,
      eventId: string,
      outcome: { status: SendStatus; reason?: string; messageId?: string },
    ): Promise<void> {
      await Send.build(UpdateItemCommand)
        .item({ companyId, eventId, ...outcome })
        .send();
    },

    async releaseSend(companyId: string, eventId: string): Promise<void> {
      await Send.build(DeleteItemCommand).key({ companyId, eventId }).send();
    },
  };
}
