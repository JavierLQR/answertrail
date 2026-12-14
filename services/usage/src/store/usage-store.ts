// La tabla de usage: el plan y los créditos de cada empresa, lo usado cada mes, las reservas de la
// saga, las compras ya sumadas y los documentos (diseño · usage). El único sitio que conoce las
// claves y DynamoDB.
import { type Interval, Plan, type PlanLimits, PLANS } from '@answertrail/contracts';
import { ifConditionHolds, isConditionFailure, retryOnConflict } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { DeleteItemCommand } from 'dynamodb-toolbox/entity/actions/delete';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { PutTransaction } from 'dynamodb-toolbox/entity/actions/transactPut';
import { UpdateTransaction } from 'dynamodb-toolbox/entity/actions/transactUpdate';
import { execute, isTransactionCancelled } from 'dynamodb-toolbox/entity/actions/transactWrite';
import { $add, $remove, UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { boolean } from 'dynamodb-toolbox/schema/boolean';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { QueryCommand } from 'dynamodb-toolbox/table/actions/query';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import type { Account, MonthUsage, Reservation, UsageDeps } from '../domain/types';

const pk = () => string().key().savedAs('PK').transform(prefix('COMPANY'));
const fixedSk = <V extends string>(value: V) => string().key().savedAs('SK').const(value).hidden();

export function createUsageStore(doc: DynamoDBDocumentClient, tableName: string) {
  const table = new Table({
    name: tableName,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    documentClient: doc,
    entityAttributeSavedAs: 'type',
  });

  // Un límite "sin límite" (null) es un atributo que no está.
  const AccountItem = new Entity({
    name: 'account',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      sk: fixedSk('PLAN'),
      plan: string()
        .enum(...Plan.options)
        .optional(),
      interval: string().enum('month', 'year').optional(),
      questionsPerMonth: number().optional(),
      documentsLimit: number().optional(),
      seatsLimit: number().optional(),
      credits: number().optional(),
      trialEndsAt: string().optional(),
      // El occurredAt del PlanChanged que puso el plan: uno más viejo no lo pisa.
      planAt: string().optional(),
    }),
  });

  const MonthItem = new Entity({
    name: 'month',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      month: string().key().savedAs('SK').transform(prefix('MONTH')),
      questionsUsed: number().optional(),
      tokens: number().optional(),
      warned: boolean().optional(),
    }),
  });

  const ReservationItem = new Entity({
    name: 'reservation',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      questionnaireId: string().key().savedAs('SK').transform(prefix('RESERVATION')),
      status: string().enum('RESERVED', 'REJECTED'),
      questions: number(),
      month: string(),
      fromMonth: number().optional(),
      fromCredits: number().optional(),
      available: number().optional(),
    }),
  });

  // Una compra ya sumada (por el eventId de CreditsPurchased): no se suma dos veces.
  const PurchaseItem = new Entity({
    name: 'purchase',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      eventId: string().key().savedAs('SK').transform(prefix('PURCHASE')),
      credits: number(),
    }),
  });

  const DocItem = new Entity({
    name: 'doc',
    table,
    timestamps: false,
    schema: item({
      companyId: pk(),
      documentId: string().key().savedAs('SK').transform(prefix('DOC')),
    }),
  });

  /** ¿Se canceló la transacción por una condición o por chocar con otra? Entonces, otra vuelta. */
  const lostRace = (error: unknown) =>
    isTransactionCancelled(error) &&
    (error.CancellationReasons ?? []).some(
      (reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict',
    );

  const store = {
    async getAccount(companyId: string): Promise<Account> {
      const { Item } = await AccountItem.build(GetItemCommand)
        .key({ companyId })
        .options({ consistent: true })
        .send();
      const plan = Item?.plan ?? 'free';
      const limits: PlanLimits = Item?.questionsPerMonth
        ? {
            questionsPerMonth: Item.questionsPerMonth,
            documents: Item.documentsLimit ?? null,
            seats: Item.seatsLimit ?? null,
          }
        : PLANS[plan];
      return {
        plan,
        interval: (Item?.interval as Interval | undefined) ?? null,
        limits,
        credits: Item?.credits ?? 0,
        trialEndsAt: Item?.trialEndsAt ?? null,
      };
    },

    async getMonth(companyId: string, month: string): Promise<MonthUsage> {
      const { Item } = await MonthItem.build(GetItemCommand)
        .key({ companyId, month })
        .options({ consistent: true })
        .send();
      return {
        questionsUsed: Item?.questionsUsed ?? 0,
        tokens: Item?.tokens ?? 0,
        warned: Item?.warned ?? false,
      };
    },

    async getReservation(
      companyId: string,
      questionnaireId: string,
    ): Promise<Reservation | undefined> {
      const { Item } = await ReservationItem.build(GetItemCommand)
        .key({ companyId, questionnaireId })
        .options({ consistent: true })
        .send();
      return Item && { ...Item };
    },

    async commitReservation(
      input: Parameters<UsageDeps['commitReservation']>[0],
    ): Promise<boolean> {
      const { companyId, questionnaireId, month, questions, fromMonth, fromCredits } = input;
      const writes = [
        ReservationItem.build(PutTransaction)
          .item({
            companyId,
            questionnaireId,
            status: 'RESERVED',
            questions,
            month,
            fromMonth,
            fromCredits,
          })
          .options({
            condition: {
              or: [
                { attr: 'questionnaireId', exists: false },
                { attr: 'status', eq: 'REJECTED' },
              ],
            },
          }),
        // El mes no pasa del límite: lo garantiza la condición, aunque haya otra reserva a la vez.
        // Sin nada del mes no se toca: tras bajar de plan puede estar ya por encima del límite.
        ...(fromMonth > 0
          ? [
              MonthItem.build(UpdateTransaction)
                .item({ companyId, month, questionsUsed: $add(fromMonth) })
                .options({
                  condition: {
                    or: [
                      { attr: 'questionsUsed', exists: false },
                      { attr: 'questionsUsed', lte: input.monthLimit - fromMonth },
                    ],
                  },
                }),
            ]
          : []),
        ...(fromCredits > 0
          ? [
              AccountItem.build(UpdateTransaction)
                .item({ companyId, credits: $add(-fromCredits) })
                .options({ condition: { attr: 'credits', gte: fromCredits } }),
            ]
          : []),
      ] as const;
      try {
        await execute(...writes);
        return true;
      } catch (error) {
        if (lostRace(error)) return false;
        throw error;
      }
    },

    recordRejection(input: Parameters<UsageDeps['recordRejection']>[0]): Promise<boolean> {
      const { companyId, questionnaireId, month, questions, available } = input;
      return ifConditionHolds(
        ReservationItem.build(PutItemCommand)
          .item({ companyId, questionnaireId, status: 'REJECTED', questions, month, available })
          .options({
            condition: {
              or: [
                { attr: 'questionnaireId', exists: false },
                { attr: 'status', eq: 'REJECTED' },
              ],
            },
          })
          .send(),
      );
    },

    async markWarned(companyId: string, month: string, threshold: number) {
      try {
        const { Attributes } = await MonthItem.build(UpdateItemCommand)
          .item({ companyId, month, warned: true })
          .options({
            condition: {
              and: [
                { attr: 'warned', exists: false },
                { attr: 'questionsUsed', gte: threshold },
              ],
            },
            returnValues: 'ALL_NEW',
          })
          .send();
        return Attributes?.questionsUsed ?? null;
      } catch (error) {
        if (isConditionFailure(error)) return null;
        throw error;
      }
    },

    /** El plan que llega de billing; no toca los créditos. */
    async applyPlan(
      companyId: string,
      change: {
        plan: Plan;
        interval: Interval | null;
        limits: PlanLimits;
        trialEndsAt: string | null;
      },
      planAt: string,
    ): Promise<boolean> {
      const { plan, interval, limits, trialEndsAt } = change;
      return ifConditionHolds(
        AccountItem.build(UpdateItemCommand)
          .item({
            companyId,
            plan,
            interval: interval ?? $remove(),
            questionsPerMonth: limits.questionsPerMonth,
            documentsLimit: limits.documents ?? $remove(),
            seatsLimit: limits.seats ?? $remove(),
            trialEndsAt: trialEndsAt ?? $remove(),
            planAt,
          })
          .options({
            condition: {
              or: [
                { attr: 'planAt', exists: false },
                { attr: 'planAt', lte: planAt },
              ],
            },
          })
          .send(),
      );
    },

    /**
     * Suma los créditos de una compra (una vez por eventId): false solo si ya estaban sumados. Un
     * choque con otra transacción se reintenta (si no, esos créditos se perderían).
     */
    async addCredits(companyId: string, eventId: string, credits: number): Promise<boolean> {
      try {
        await retryOnConflict(() =>
          execute(
            PurchaseItem.build(PutTransaction)
              .item({ companyId, eventId, credits })
              .options({ condition: { attr: 'eventId', exists: false } }),
            AccountItem.build(UpdateTransaction).item({ companyId, credits: $add(credits) }),
          ),
        );
        return true;
      } catch (error) {
        const purchase = isTransactionCancelled(error) && error.CancellationReasons?.[0]?.Code;
        if (purchase === 'ConditionalCheckFailed') return false;
        throw error;
      }
    },

    async addTokens(companyId: string, month: string, tokens: number): Promise<void> {
      await MonthItem.build(UpdateItemCommand)
        .item({ companyId, month, tokens: $add(tokens) })
        .send();
    },

    async addDocument(companyId: string, documentId: string): Promise<void> {
      await DocItem.build(PutItemCommand).item({ companyId, documentId }).send();
    },

    async removeDocument(companyId: string, documentId: string): Promise<void> {
      await DocItem.build(DeleteItemCommand).key({ companyId, documentId }).send();
    },

    async countDocuments(companyId: string): Promise<number> {
      const { Count = 0 } = await table
        .build(QueryCommand)
        .query({ partition: `COMPANY#${companyId}`, range: { beginsWith: 'DOC#' } })
        .options({ select: 'COUNT', maxPages: Infinity })
        .send();
      return Count;
    },
  };
  return store;
}
