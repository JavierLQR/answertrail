// La tabla de audit (diseño · Modelo de datos · audit): las entradas del historial de cada empresa
// (COMPANY#<id> / AT#<occurredAt>#<eventId>, que caducan al año) y los nombres de quien actúa
// (COMPANY#<id> / ACTOR#<id>). El único sitio que conoce las claves y DynamoDB.
import { ifConditionHolds, PAGE_SIZE, toPage } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { any } from 'dynamodb-toolbox/schema/any';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import type { Actor, AuditRecord, AuditStore } from '../domain/types';

/** Una entrada del historial se borra sola al año (TTL). */
const ENTRY_TTL_SECONDS = 365 * 24 * 3600;

const pk = () => string().key().savedAs('PK').transform(prefix('COMPANY'));
/**
 * La clave de una entrada dentro de su empresa, y el cursor de la página siguiente. Dentro de un
 * mismo segundo el orden no está garantizado: el relay da la hora del stream, redondeada al
 * segundo, y desempatar con otra cosa cambiaría la clave entre reintentos (la entrada saldría dos
 * veces).
 */
const sortKeyOf = ({ occurredAt, eventId }: { occurredAt: string; eventId: string }) =>
  `${occurredAt}#${eventId}`;

export function createAuditStore(doc: DynamoDBDocumentClient, tableName: string): AuditStore {
  const table = new Table({
    name: tableName,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    documentClient: doc,
    entityAttributeSavedAs: 'type',
  });

  // `type` es el atributo de la entidad (lo pone Toolbox): el tipo del evento va en `eventType`.
  const Entry = new Entity({
    name: 'entry',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      at: string().key().savedAs('SK').transform(prefix('AT')),
      eventId: string(),
      occurredAt: string(),
      // Sin enum: una entrada de un tipo que se retire se sigue leyendo (el consumer solo recibe
      // los de AUDITED_EVENTS).
      eventType: string(),
      actorId: string().optional(),
      correlationId: string(),
      data: any(),
      expiresAt: number(),
    }),
  });

  const ActorItem = new Entity({
    name: 'actor',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      actorId: string().key().savedAs('SK').transform(prefix('ACTOR')),
      name: string(),
      kind: string().enum('person', 'key'),
    }),
  });

  return {
    saveEntry: (record) =>
      ifConditionHolds(
        Entry.build(PutItemCommand)
          .item({
            companyId: record.companyId,
            at: sortKeyOf(record),
            eventId: record.eventId,
            occurredAt: record.occurredAt,
            eventType: record.type,
            actorId: record.actorId ?? undefined,
            correlationId: record.correlationId,
            data: record.data,
            expiresAt: Math.floor(Date.parse(record.occurredAt) / 1000) + ENTRY_TTL_SECONDS,
          })
          .options({ condition: { attr: 'eventId', exists: false } })
          .send(),
      ),

    async saveActor(actor) {
      await ActorItem.build(PutItemCommand).item(actor).send();
    },

    async listEntries(companyId, cursor) {
      const partition = `COMPANY#${companyId}`;
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Entry)
        .query({ partition, range: { beginsWith: 'AT#' } })
        .options({
          reverse: true,
          limit: PAGE_SIZE + 1, // uno de más: así se sabe si hay otra página
          // El cursor solo dice dónde empezar dentro de la empresa de quien pregunta.
          exclusiveStartKey: cursor ? { PK: partition, SK: `AT#${cursor}` } : undefined,
        })
        .send();
      const records: AuditRecord[] = Items.map((found) => ({
        companyId: found.companyId,
        eventId: found.eventId,
        occurredAt: found.occurredAt,
        type: found.eventType,
        actorId: found.actorId ?? null,
        correlationId: found.correlationId,
        data: found.data as Record<string, unknown>,
      }));
      return toPage(records, sortKeyOf);
    },

    async listActors(companyId): Promise<Actor[]> {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(ActorItem)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'ACTOR#' } })
        .options({ maxPages: Infinity })
        .send();
      return Items;
    },
  };
}
