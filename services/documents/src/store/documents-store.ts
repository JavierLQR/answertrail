// La tabla de documents: el único sitio que conoce las claves (PK/SK) y DynamoDB. Un documento es una
// entidad de DynamoDB-Toolbox: valida lo que se escribe y tipa lo que se lee.
// Diseño completo en docs/design (Modelo de datos · documents).
import { DocumentStatus, PLANS } from '@answertrail/contracts';
import { ifConditionHolds, isConditionFailure, PAGE_SIZE, toPage } from '@answertrail/lambda';
import type { StreamChange } from '@answertrail/contracts/bus';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { EntityFormatter } from 'dynamodb-toolbox/entity/actions/format';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { $remove } from 'dynamodb-toolbox/entity/actions/update/symbols';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import type { DocumentChange, DocumentRecord, DocumentRef, DocumentsStore } from '../domain/types';

// companyId "acme" se guarda como PK "COMPANY#acme" y documentId como SK "DOC#d_…"; al leer vuelven
// a ser "acme" y "d_…". El nombre de la entidad va en "type", como dice el diseño.
const documentSchema = item({
  companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
  documentId: string().key().savedAs('SK').transform(prefix('DOC')),
  fileName: string(),
  size: number(),
  status: string().enum(...DocumentStatus.options),
  pages: number().optional(),
  chunks: number().optional(),
  failureReason: string().optional(),
  uploadedBy: string(),
  correlationId: string(),
  createdAt: string(),
  expiresAt: number().optional(),
  // Quién lo borra (fase 4): se apunta justo antes de borrarlo y el relay lo lee del stream.
  deletedBy: string().optional(),
});

const documentsTable = (name?: string, documentClient?: DynamoDBDocumentClient) =>
  new Table({
    name,
    documentClient,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    entityAttributeSavedAs: 'type',
  });

const documentEntity = (table: ReturnType<typeof documentsTable>) =>
  new Entity({ name: 'document', table, timestamps: false, schema: documentSchema });

// Para leer las imágenes del stream basta el esquema: ni nombre de tabla ni cliente.
const imageFormatter = documentEntity(documentsTable()).build(EntityFormatter);

/** Un ítem crudo del stream → el documento, validado con el mismo esquema que la tabla. */
export function parseDocumentImage(image: Record<string, unknown>): DocumentRecord {
  return imageFormatter.format(image);
}

/**
 * Un cambio crudo del stream → el del documento; undefined si la ficha no es un documento (el
 * límite del plan, desde la fase 3), que el relay ignora.
 */
export function toDocumentChange({
  eventName,
  oldImage,
  newImage,
}: StreamChange): DocumentChange | undefined {
  if ((newImage ?? oldImage)?.type !== 'document') return undefined;
  return {
    eventName,
    old: oldImage && parseDocumentImage(oldImage),
    new: newImage && parseDocumentImage(newImage),
  };
}

export function createDocumentsStore(
  doc: DynamoDBDocumentClient,
  tableName: string,
): DocumentsStore {
  const table = documentsTable(tableName, doc);
  const Document = documentEntity(table);

  // El límite de documentos del plan (de PlanChanged): sin límite es sin atributo; `planAt` es el
  // occurredAt del cambio que lo puso.
  const Limits = new Entity({
    name: 'limits',
    table,
    timestamps: false,
    schema: item({
      companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
      sk: string().key().savedAs('SK').const('LIMITS').hidden(),
      documentsLimit: number().optional(),
      planAt: string(),
    }),
  });

  return {
    async createDocument(record: DocumentRecord): Promise<void> {
      await Document.build(PutItemCommand).item(record).send();
    },

    async countDocuments(companyId) {
      const { Count = 0 } = await table
        .build(QueryCommand)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'DOC#' } })
        .options({ select: 'COUNT', maxPages: Infinity })
        .send();
      return Count;
    },

    async getDocumentLimit(companyId) {
      const { Item } = await Limits.build(GetItemCommand).key({ companyId }).send();
      return Item ? (Item.documentsLimit ?? null) : PLANS.free.documents;
    },

    saveDocumentLimit: (companyId, limit, planAt) =>
      ifConditionHolds(
        Limits.build(PutItemCommand)
          .item({ companyId, documentsLimit: limit ?? undefined, planAt })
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

    async getDocument(ref: DocumentRef): Promise<DocumentRecord | undefined> {
      return (await Document.build(GetItemCommand).key(ref).send()).Item;
    },

    async listDocuments(companyId: string, cursor?: string) {
      const partition = `COMPANY#${companyId}`;
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Document)
        .query({ partition, range: { beginsWith: 'DOC#' } })
        .options({
          reverse: true,
          limit: PAGE_SIZE + 1, // uno de más: así se sabe si hay otra página
          // El cursor solo dice dónde empezar dentro de la empresa de quien pregunta.
          exclusiveStartKey: cursor ? { PK: partition, SK: `DOC#${cursor}` } : undefined,
        })
        .send();
      return toPage(Items, (document) => document.documentId);
    },

    async removeDocument(ref: DocumentRef, deletedBy: string): Promise<boolean> {
      // Quién lo borra, en la ficha antes de borrarla: el relay lo lee de la imagen vieja. Si otro
      // lo marca después, el borrado es el suyo.
      const marked = await ifConditionHolds(
        Document.build(UpdateItemCommand)
          .item({ ...ref, deletedBy })
          .options({ condition: { attr: 'documentId', exists: true } })
          .send(),
      );
      if (!marked) return false;
      return ifConditionHolds(
        Document.build(DeleteItemCommand)
          .key(ref)
          .options({ condition: { attr: 'deletedBy', eq: deletedBy } })
          .send(),
      );
    },

    async claimDocument(ref: DocumentRef): Promise<DocumentRecord | undefined> {
      try {
        const { Attributes } = await Document.build(UpdateItemCommand)
          .item({ ...ref, status: 'EXTRACTING', expiresAt: $remove() })
          .options({
            condition: { attr: 'status', in: ['PENDING', 'EXTRACTING'] },
            returnValues: 'ALL_NEW',
          })
          .send();
        return Attributes;
      } catch (error) {
        if (isConditionFailure(error)) return undefined;
        throw error;
      }
    },

    finishExtraction(ref: DocumentRef, pages: number): Promise<boolean> {
      return ifConditionHolds(
        Document.build(UpdateItemCommand)
          .item({ ...ref, status: 'INDEXING', pages })
          .options({ condition: { attr: 'status', eq: 'EXTRACTING' } })
          .send(),
      );
    },

    failExtraction(ref: DocumentRef, reason: string): Promise<boolean> {
      return ifConditionHolds(
        Document.build(UpdateItemCommand)
          .item({ ...ref, status: 'FAILED', failureReason: reason })
          .options({ condition: { attr: 'status', eq: 'EXTRACTING' } })
          .send(),
      );
    },

    markIndexed(ref: DocumentRef, chunks: number): Promise<boolean> {
      return ifConditionHolds(
        Document.build(UpdateItemCommand)
          .item({ ...ref, status: 'READY', chunks })
          .options({ condition: { attr: 'status', eq: 'INDEXING' } })
          .send(),
      );
    },

    failIndexing(ref: DocumentRef, reason: string): Promise<boolean> {
      return ifConditionHolds(
        Document.build(UpdateItemCommand)
          .item({ ...ref, status: 'FAILED', failureReason: reason })
          .options({ condition: { attr: 'status', eq: 'INDEXING' } })
          .send(),
      );
    },
  };
}
