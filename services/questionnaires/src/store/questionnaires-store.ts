// La tabla de questionnaires: el único sitio que conoce las claves (PK/SK) y DynamoDB. Dos tipos de
// ítem: la cabecera vive con la empresa (para listar) y las preguntas en el cajón del cuestionario
// (para leerlas juntas y en orden). Diseño completo en docs/design (Modelo de datos · questionnaires).
import { QuestionnaireStatus, QuestionStatus } from '@answertrail/contracts';
import type { StreamChange } from '@answertrail/contracts/bus';
import { ifConditionHolds, isConditionFailure, PAGE_SIZE, toPage } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { EntityFormatter } from 'dynamodb-toolbox/entity/actions/format';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import {
  execute as executeTransaction,
  isTransactionCancelled,
} from 'dynamodb-toolbox/entity/actions/transactWrite';
import { UpdateTransaction } from 'dynamodb-toolbox/entity/actions/transactUpdate';
import { UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { $add, $remove, $set } from 'dynamodb-toolbox/entity/actions/update/symbols';
import { item } from 'dynamodb-toolbox/schema/item';
import { list } from 'dynamodb-toolbox/schema/list';
import { map } from 'dynamodb-toolbox/schema/map';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import { questionId } from '../domain/keys';
import type {
  QuestionnaireChange,
  QuestionnaireRecord,
  QuestionnairesStore,
} from '../domain/types';

const questionnaireSchema = item({
  companyId: string().key().savedAs('PK').transform(prefix('COMPANY')),
  questionnaireId: string().key().savedAs('SK').transform(prefix('QNR')),
  fileName: string(),
  size: number(),
  format: string().enum('xlsx', 'csv'),
  status: string().enum(...QuestionnaireStatus.options),
  total: number(),
  done: number(),
  toReview: number(),
  failureReason: string().optional(),
  uploadedBy: string(),
  correlationId: string(),
  createdAt: string(),
  expiresAt: number().optional(),
});

const questionSchema = item({
  questionnaireId: string().key().savedAs('PK').transform(prefix('QNR')),
  questionId: string().key().savedAs('SK').transform(prefix('Q')),
  companyId: string(),
  correlationId: string(),
  uploadedBy: string(),
  row: number(),
  text: string(),
  status: string().enum(...QuestionStatus.options),
  answer: string().optional(),
  citations: list(map({ documentId: string(), documentName: string(), page: number() })).optional(),
  reason: string().optional(),
  nextAttemptAt: string().optional(),
});

const questionnairesTable = (name?: string, documentClient?: DynamoDBDocumentClient) =>
  new Table({
    name,
    documentClient,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    entityAttributeSavedAs: 'type',
  });
type QuestionnairesTable = ReturnType<typeof questionnairesTable>;

const questionnaireEntity = (table: QuestionnairesTable) =>
  new Entity({ name: 'questionnaire', table, timestamps: false, schema: questionnaireSchema });
const questionEntity = (table: QuestionnairesTable) =>
  new Entity({ name: 'question', table, timestamps: false, schema: questionSchema });

const questionnaireImage = questionnaireEntity(questionnairesTable()).build(EntityFormatter);
const questionImage = questionEntity(questionnairesTable()).build(EntityFormatter);

/** Un cambio crudo del stream → la cabecera o la pregunta, validada con el mismo esquema que la tabla. */
export function toQuestionnaireChange({
  eventName,
  oldImage,
  newImage,
}: StreamChange): QuestionnaireChange | undefined {
  // El atributo `type` lo pone Toolbox: dice de qué entidad es el ítem.
  const type = (newImage ?? oldImage)?.type;
  if (type === 'question') {
    const read = (image?: Record<string, unknown>) => image && questionImage.format(image);
    return { kind: 'question', eventName, old: read(oldImage), new: read(newImage) };
  }
  if (type === 'questionnaire') {
    const read = (image?: Record<string, unknown>) => image && questionnaireImage.format(image);
    return { kind: 'questionnaire', eventName, old: read(oldImage), new: read(newImage) };
  }
  return undefined;
}

export function createQuestionnairesStore(
  doc: DynamoDBDocumentClient,
  tableName: string,
): QuestionnairesStore {
  const table = questionnairesTable(tableName, doc);
  const Questionnaire = questionnaireEntity(table);
  const Question = questionEntity(table);

  return {
    async createQuestionnaire(record) {
      await Questionnaire.build(PutItemCommand).item(record).send();
    },

    async getQuestionnaire(ref) {
      return (await Questionnaire.build(GetItemCommand).key(ref).send()).Item;
    },

    async listQuestionnaires(companyId, cursor) {
      const partition = `COMPANY#${companyId}`;
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Questionnaire)
        .query({ partition, range: { beginsWith: 'QNR#' } })
        .options({
          reverse: true,
          limit: PAGE_SIZE + 1,
          // El cursor solo dice dónde empezar dentro de la empresa de quien pregunta.
          exclusiveStartKey: cursor ? { PK: partition, SK: `QNR#${cursor}` } : undefined,
        })
        .send();
      return toPage(Items, (questionnaire) => questionnaire.questionnaireId);
    },

    removePending(ref) {
      return ifConditionHolds(
        Questionnaire.build(DeleteItemCommand)
          .key(ref)
          .options({ condition: { attr: 'status', eq: 'PENDING' } })
          .send(),
      );
    },

    async getQuestions(id) {
      const { Items = [] } = await table
        .build(QueryCommand)
        .entities(Question)
        .query({ partition: `QNR#${id}`, range: { beginsWith: 'Q#' } })
        .options({ maxPages: Number.POSITIVE_INFINITY }) // 500 preguntas con respuesta pueden pasar de 1 MB
        .send();
      return Items;
    },

    async claimQuestionnaire(ref) {
      try {
        const { Attributes } = await Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'PARSING', expiresAt: $remove() })
          .options({
            condition: { attr: 'status', in: ['PENDING', 'PARSING'] },
            returnValues: 'ALL_NEW',
          })
          .send();
        return Attributes as QuestionnaireRecord | undefined;
      } catch (error) {
        if (isConditionFailure(error)) return undefined;
        throw error;
      }
    },

    async saveQuestions(questionnaire, questions) {
      // Cada una solo si no existe: un reintento de S3 llega cuando ya hay respuestas, y BatchWrite
      // (que no admite condiciones) las devolvería a PENDING. De 25 en 25, en paralelo.
      for (let start = 0; start < questions.length; start += 25) {
        await Promise.all(
          questions.slice(start, start + 25).map((question, i) =>
            ifConditionHolds(
              Question.build(PutItemCommand)
                .item({
                  questionnaireId: questionnaire.questionnaireId,
                  questionId: questionId(start + i + 1),
                  companyId: questionnaire.companyId,
                  correlationId: questionnaire.correlationId,
                  uploadedBy: questionnaire.uploadedBy,
                  row: question.row,
                  text: question.text,
                  status: 'PENDING',
                })
                .options({ condition: { attr: 'questionId', exists: false } })
                .send(),
            ),
          ),
        );
      }
    },

    startAnswering(ref, total) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'ANSWERING', total })
          .options({ condition: { attr: 'status', eq: 'PARSING' } })
          .send(),
      );
    },

    failQuestionnaire(ref, reason) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'FAILED', failureReason: reason, expiresAt: $remove() })
          .options({ condition: { attr: 'status', in: ['PENDING', 'PARSING'] } })
          .send(),
      );
    },

    async recordAnswer(ref, id, result) {
      try {
        // La respuesta y el contador van juntos: o las dos cosas, o ninguna. Una respuesta repetida
        // falla en la condición de la pregunta y no suma dos veces. La clave de la pregunta no lleva
        // la empresa: se comprueba aquí, y la cabecera debe existir (si no, Update la crearía).
        await executeTransaction(
          Question.build(UpdateTransaction)
            .item({
              questionnaireId: ref.questionnaireId,
              questionId: id,
              status: result.status,
              answer: result.answer,
              // $set: la lista entera (sin él, Toolbox la actualiza elemento a elemento y falla).
              citations: $set(result.citations),
              // Respondida tras una espera: el motivo de la cuota ya no vale.
              reason: result.reason ?? $remove(),
              nextAttemptAt: $remove(),
            })
            .options({
              condition: {
                and: [
                  { attr: 'status', in: ['PENDING', 'WAITING'] },
                  { attr: 'companyId', eq: ref.companyId },
                ],
              },
            }),
          // Puede llegar mientras sigue en PARSING: el parser lo cierra después si ya están todas.
          Questionnaire.build(UpdateTransaction)
            .item({
              ...ref,
              done: $add(1),
              toReview: $add(result.status === 'TO_REVIEW' ? 1 : 0),
            })
            .options({ condition: { attr: 'status', in: ['PARSING', 'ANSWERING'] } }),
        );
        return true;
      } catch (error) {
        const reasons = isTransactionCancelled(error) ? error.CancellationReasons : undefined;
        if (reasons?.[0]?.Code === 'ConditionalCheckFailed') return false;
        throw error;
      }
    },

    delayQuestion(ref, id, reason, nextAttemptAt) {
      return ifConditionHolds(
        Question.build(UpdateItemCommand)
          .item({
            questionnaireId: ref.questionnaireId,
            questionId: id,
            status: 'WAITING',
            reason,
            nextAttemptAt,
          })
          .options({
            condition: {
              and: [
                // Desde WAITING también: cada hora de espera trae su hora nueva.
                { attr: 'status', in: ['PENDING', 'WAITING'] },
                { attr: 'companyId', eq: ref.companyId },
              ],
            },
          })
          .send(),
      );
    },

    markReadyIfDone(ref) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'READY' })
          .options({
            condition: {
              and: [
                { attr: 'status', eq: 'ANSWERING' },
                { attr: 'done', eq: { attr: 'total' } },
              ],
            },
          })
          .send(),
      );
    },
  };
}
