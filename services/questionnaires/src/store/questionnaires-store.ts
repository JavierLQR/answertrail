// La tabla de questionnaires: el único sitio que conoce las claves (PK/SK) y DynamoDB. Dos tipos de
// ítem: la cabecera vive con la empresa (para listar) y las preguntas en el cajón del cuestionario
// (para leerlas juntas y en orden). Diseño completo en docs/design (Modelo de datos · questionnaires).
import { QuestionnaireStatus, QuestionStatus } from '@answertrail/contracts';
import type { StreamChange } from '@answertrail/contracts/bus';
import {
  ifConditionHolds,
  isConditionFailure,
  PAGE_SIZE,
  retryOnConflict,
  toPage,
} from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { ConditionCheck } from 'dynamodb-toolbox/entity/actions/transactCheck';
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
import {
  HAS_RESULT,
  type QuestionnaireChange,
  type QuestionnaireRecord,
  type QuestionnairesStore,
  type QuestionRecord,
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
  quotaAvailable: number().optional(),
  uploadedBy: string(),
  correlationId: string(),
  createdAt: string(),
  expiresAt: number().optional(),
  approvedBy: string().optional(),
  approvedAt: string().optional(),
  lastExportedAt: string().optional(),
  lastExportedBy: string().optional(),
  sheet: number().optional(),
  headerRow: number().optional(),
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
  reviewedBy: string().optional(),
  reviewedAt: string().optional(),
  fileName: string().optional(),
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

  /** Todas las preguntas, en el orden de la hoja. */
  const getQuestions = async (id: string, options?: { consistent?: boolean }) => {
    const { Items = [] } = await table
      .build(QueryCommand)
      .entities(Question)
      .query({ partition: `QNR#${id}`, range: { beginsWith: 'Q#' } })
      // 500 preguntas con respuesta pueden pasar de 1 MB: todas las páginas.
      .options({ maxPages: Number.POSITIVE_INFINITY, consistent: options?.consistent })
      .send();
    return Items;
  };

  return {
    async createQuestionnaire(record) {
      await Questionnaire.build(PutItemCommand).item(record).send();
    },

    async getQuestionnaire(ref, options) {
      return (
        await Questionnaire.build(GetItemCommand)
          .key(ref)
          .options({ consistent: options?.consistent })
          .send()
      ).Item;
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

    getQuestions: (id, options) => getQuestions(id, options),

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
      // Retenidas (HELD) hasta que haya cupo. Cada una solo si no existe: un reintento de S3 no
      // debe devolver a HELD las que ya salieron (BatchWrite no admite condiciones). De 25 en 25.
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
                  fileName: questionnaire.fileName,
                  row: question.row,
                  text: question.text,
                  status: 'HELD',
                })
                .options({ condition: { attr: 'questionId', exists: false } })
                .send(),
            ),
          ),
        );
      }
    },

    submitQuestionnaire(ref, total, layout) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'SUBMITTED', total, ...layout })
          .options({ condition: { attr: 'status', eq: 'PARSING' } })
          .send(),
      );
    },

    startAnswering(ref) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'ANSWERING' })
          .options({ condition: { attr: 'status', eq: 'SUBMITTED' } })
          .send(),
      );
    },

    async releaseQuestions(ref) {
      // Una a una, condicionada a seguir retenida y a ser de esa empresa (la clave de la pregunta no
      // la lleva): repetirlo no hace nada. De 25 en 25, en paralelo.
      const held = (await getQuestions(ref.questionnaireId, { consistent: true })).filter(
        (question) => question.status === 'HELD' && question.companyId === ref.companyId,
      );
      let released = 0;
      for (let start = 0; start < held.length; start += 25) {
        const results = await Promise.all(
          held.slice(start, start + 25).map((question) =>
            ifConditionHolds(
              Question.build(UpdateItemCommand)
                .item({
                  questionnaireId: ref.questionnaireId,
                  questionId: question.questionId,
                  status: 'PENDING',
                })
                .options({
                  condition: {
                    and: [
                      { attr: 'status', eq: 'HELD' },
                      { attr: 'companyId', eq: ref.companyId },
                    ],
                  },
                })
                .send(),
            ),
          ),
        );
        released += results.filter(Boolean).length;
      }
      return released;
    },

    blockQuestionnaire(ref, available) {
      return ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'NO_QUOTA', quotaAvailable: available })
          .options({ condition: { attr: 'status', eq: 'SUBMITTED' } })
          .send(),
      );
    },

    async markExported(ref, by, at) {
      await ifConditionHolds(
        Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, lastExportedAt: at, lastExportedBy: by })
          .options({ condition: { attr: 'questionnaireId', exists: true } })
          .send(),
      );
    },

    async resubmitQuestionnaire(ref) {
      try {
        const { Attributes } = await Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'SUBMITTED' })
          .options({ condition: { attr: 'status', eq: 'NO_QUOTA' }, returnValues: 'ALL_NEW' })
          .send();
        return Attributes as QuestionnaireRecord | undefined;
      } catch (error) {
        if (isConditionFailure(error)) return undefined;
        throw error;
      }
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

    async approveQuestionnaire(ref, approvedBy, approvedAt) {
      try {
        const { Attributes } = await Questionnaire.build(UpdateItemCommand)
          .item({ ...ref, status: 'APPROVED', approvedBy, approvedAt })
          .options({
            // Q5: solo listo y sin nada por revisar.
            condition: {
              and: [
                { attr: 'status', eq: 'READY' },
                { attr: 'toReview', eq: 0 },
              ],
            },
            returnValues: 'ALL_NEW',
          })
          .send();
        return Attributes as QuestionnaireRecord | undefined;
      } catch (error) {
        if (isConditionFailure(error)) return undefined;
        throw error;
      }
    },

    reviewQuestion(ref, questionId, answer, basedOn, reviewedBy, reviewedAt) {
      const key = { questionnaireId: ref.questionnaireId, questionId };
      const editable = { attr: 'status' as const, in: ['ANSWERING' as const, 'READY' as const] };
      // Si DynamoDB la cancela solo por chocar con otra transacción (otra respuesta o revisión del
      // mismo cuestionario, a la vez), se vuelve a leer y a intentar.
      return retryOnConflict(async () => {
        const { Item: question } = await Question.build(GetItemCommand)
          .key(key)
          .options({ consistent: true })
          .send();
        // La clave de la pregunta no lleva la empresa: se comprueba aquí y en la condición.
        if (
          !question ||
          question.companyId !== ref.companyId ||
          !HAS_RESULT.includes(question.status)
        ) {
          return { outcome: 'not-found' as const };
        }
        const wasToReview = question.status === 'TO_REVIEW';
        try {
          await executeTransaction(
            Question.build(UpdateTransaction)
              .item({
                ...key,
                status: 'REVIEWED',
                answer,
                reason: $remove(),
                reviewedBy,
                reviewedAt,
              })
              .options({
                condition: {
                  and: [
                    { attr: 'status', eq: question.status },
                    { attr: 'companyId', eq: ref.companyId },
                    // Sobre la versión que veía: si otra persona la cambió después, falla (changed).
                    basedOn === null
                      ? { attr: 'reviewedAt', exists: false }
                      : { attr: 'reviewedAt', eq: basedOn },
                  ],
                },
              }),
            wasToReview
              ? Questionnaire.build(UpdateTransaction)
                  .item({ ...ref, toReview: $add(-1) })
                  .options({ condition: editable })
              : Questionnaire.build(ConditionCheck).key(ref).condition(editable),
          );
        } catch (error) {
          const reasons = isTransactionCancelled(error) ? (error.CancellationReasons ?? []) : [];
          if (reasons[1]?.Code === 'ConditionalCheckFailed')
            return { outcome: 'approved' as const };
          if (reasons[0]?.Code === 'ConditionalCheckFailed') return { outcome: 'changed' as const };
          throw error; // un TransactionConflict lo reintenta retryOnConflict
        }
        const reviewed: QuestionRecord = {
          ...question,
          status: 'REVIEWED',
          answer,
          reason: undefined,
          reviewedBy,
          reviewedAt,
        };
        return { outcome: 'reviewed' as const, question: reviewed };
      });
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
