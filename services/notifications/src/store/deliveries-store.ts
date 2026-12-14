// La tabla de notifications: el registro de entregas del webhook (diseño · notifications, N2). Solo
// se añade: cada intento es un ítem nuevo que nunca se modifica, así no hay carreras entre Lambdas.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';
import { ulid } from 'ulid';

import type { DeliveryRecord } from '../domain/sender';

/** Cuántas entregas enseña la página "Webhook". */
const LATEST = 50;

export function createDeliveriesStore(doc: DynamoDBDocumentClient, tableName: string) {
  const table = new Table({
    name: tableName,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    documentClient: doc,
    entityAttributeSavedAs: 'type',
  });

  // Sin código (no respondió) o sin error (sí respondió): el atributo no se guarda.
  const Delivery = new Entity({
    name: 'delivery',
    table,
    timestamps: false,
    schema: item({
      companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
      // El ULID ordena por fecha: el último intento es el último SK.
      deliveryId: string().key().savedAs('SK').transform(prefix('DELIVERY')),
      eventType: string(),
      questionnaireId: string().optional(),
      webhookId: string(),
      attempt: number(),
      status: number().optional(),
      durationMs: number(),
      error: string().optional(),
      url: string(),
      createdAt: string(),
      expiresAt: number(),
    }),
  });

  return {
    async saveDelivery(record: Omit<DeliveryRecord, 'deliveryId'>): Promise<void> {
      const { questionnaireId, status, error, ...rest } = record;
      await Delivery.build(PutItemCommand)
        .item({
          ...rest,
          deliveryId: ulid(),
          questionnaireId: questionnaireId ?? undefined,
          status: status ?? undefined,
          error: error ?? undefined,
        })
        .send();
    },

    /** N2: las últimas 50 de la empresa, la más nueva primero. */
    async listDeliveries(companyId: string): Promise<DeliveryRecord[]> {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Delivery)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'DELIVERY#' } })
        .options({ reverse: true, limit: LATEST })
        .send();
      return Items.map((found) => ({
        ...found,
        questionnaireId: found.questionnaireId ?? null,
        status: found.status ?? null,
        error: found.error ?? null,
      }));
    },
  };
}
