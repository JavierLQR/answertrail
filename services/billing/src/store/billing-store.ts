// La tabla de billing: la suscripción de cada empresa, su cliente de Stripe (para encontrar la
// empresa desde un webhook), las compras del paquete, los avisos de Stripe y los eventos ya
// atendidos (diseño · billing). El único sitio que conoce las claves y DynamoDB.
import { Plan, SubscriptionStatus } from '@answertrail/contracts';
import type { StreamChange } from '@answertrail/contracts/bus';
import { ifConditionHolds } from '@answertrail/lambda';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Entity } from 'dynamodb-toolbox/entity';
import { EntityFormatter } from 'dynamodb-toolbox/entity/actions/format';
import { GetItemCommand } from 'dynamodb-toolbox/entity/actions/get';
import { PutItemCommand } from 'dynamodb-toolbox/entity/actions/put';
import { $remove, UpdateItemCommand } from 'dynamodb-toolbox/entity/actions/update';
import { boolean } from 'dynamodb-toolbox/schema/boolean';
import { item } from 'dynamodb-toolbox/schema/item';
import { number } from 'dynamodb-toolbox/schema/number';
import { string } from 'dynamodb-toolbox/schema/string';
import { Table } from 'dynamodb-toolbox/table';
import { prefix } from 'dynamodb-toolbox/transformers/prefix';

import { type BillingChange, type BillingStore, LIVE_STATUSES, type Notice } from '../domain/types';

/** Stripe reintenta un webhook hasta 3 días: el evento atendido se recuerda 30. */
const HANDLED_DAYS = 30;

const pk = <P extends string>(name: P) => string().key().savedAs('PK').transform(prefix(name));
const fixedSk = <V extends string>(value: V) => string().key().savedAs('SK').const(value).hidden();
const plan = () => string().enum(...Plan.options);

const billingTable = (name?: string, documentClient?: DynamoDBDocumentClient) =>
  new Table({
    name,
    documentClient,
    partitionKey: { name: 'PK', type: 'string' },
    sortKey: { name: 'SK', type: 'string' },
    entityAttributeSavedAs: 'type',
  });
type BillingTable = ReturnType<typeof billingTable>;

// Lo que falta es free: una empresa sin ficha, o con solo su cliente de Stripe.
const subscriptionEntity = (table: BillingTable) =>
  new Entity({
    name: 'subscription',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      sk: fixedSk('SUBSCRIPTION'),
      plan: plan().optional(),
      interval: string().enum('month', 'year').optional(),
      status: string()
        .enum(...SubscriptionStatus.options)
        .optional(),
      trialEndsAt: string().optional(),
      currentPeriodEnd: string().optional(),
      cancelAt: string().optional(),
      customerId: string().optional(),
      subscriptionId: string().optional(),
      trialUsed: boolean().optional(),
    }),
  });

const purchaseEntity = (table: BillingTable) =>
  new Entity({
    name: 'purchase',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      purchaseId: string().key().savedAs('SK').transform(prefix('PURCHASE')),
      credits: number(),
    }),
  });

// `at` es el fin de la prueba (TrialWillEnd) o el intento de cobro (PaymentFailed).
const noticeEntity = (table: BillingTable) =>
  new Entity({
    name: 'notice',
    table,
    timestamps: false,
    schema: item({
      companyId: pk('COMPANY'),
      noticeId: string().key().savedAs('SK').transform(prefix('NOTICE')),
      kind: string().enum('TrialWillEnd', 'PaymentFailed'),
      plan: plan(),
      at: string(),
    }),
  });

const subscriptionImage = subscriptionEntity(billingTable()).build(EntityFormatter);
const purchaseImage = purchaseEntity(billingTable()).build(EntityFormatter);
const noticeImage = noticeEntity(billingTable()).build(EntityFormatter);

/** Un cambio crudo del stream → la suscripción, la compra o el aviso, leído con su esquema. */
export function toBillingChange({
  eventName,
  oldImage,
  newImage,
}: StreamChange): BillingChange | undefined {
  const type = (newImage ?? oldImage)?.type;
  if (type === 'subscription') {
    const read = (image?: Record<string, unknown>) => image && subscriptionImage.format(image);
    return { kind: 'subscription', eventName, old: read(oldImage), new: read(newImage) };
  }
  if (type === 'purchase') {
    return { kind: 'purchase', eventName, new: newImage && purchaseImage.format(newImage) };
  }
  if (type === 'notice') {
    if (!newImage) return { kind: 'notice', eventName };
    const { at, ...rest } = noticeImage.format(newImage);
    const notice =
      rest.kind === 'TrialWillEnd'
        ? { ...rest, kind: rest.kind, trialEndsAt: at }
        : { ...rest, kind: rest.kind, attemptedAt: at };
    return { kind: 'notice', eventName, new: notice };
  }
  return undefined;
}

/** Además, el plan a mano (scripts/set-plan.sh): para el ensayo y los tests, sin Stripe. */
type ManualPlan = { setPlan(companyId: string, plan: Plan): Promise<void> };

export function createBillingStore(
  doc: DynamoDBDocumentClient,
  tableName: string,
): BillingStore & ManualPlan {
  const table = billingTable(tableName, doc);
  const SubscriptionItem = subscriptionEntity(table);
  const PurchaseItem = purchaseEntity(table);
  const NoticeItem = noticeEntity(table);

  const CustomerItem = new Entity({
    name: 'customer',
    table,
    timestamps: false,
    schema: item({
      customerId: pk('CUSTOMER'),
      sk: fixedSk('CUSTOMER'),
      companyId: string(),
    }),
  });

  const StripeEventItem = new Entity({
    name: 'stripeEvent',
    table,
    timestamps: false,
    schema: item({
      eventId: pk('STRIPEEVENT'),
      sk: fixedSk('STRIPEEVENT'),
      expiresAt: number(),
    }),
  });

  const absent = (write: Promise<unknown>) => ifConditionHolds(write).then(() => undefined);

  const getSubscription: BillingStore['getSubscription'] = async (companyId) => {
    const { Item } = await SubscriptionItem.build(GetItemCommand)
      .key({ companyId })
      .options({ consistent: true })
      .send();
    return {
      plan: Item?.plan ?? 'free',
      interval: Item?.interval ?? null,
      status: Item?.status ?? 'none',
      trialEndsAt: Item?.trialEndsAt ?? null,
      currentPeriodEnd: Item?.currentPeriodEnd ?? null,
      cancelAt: Item?.cancelAt ?? null,
      customerId: Item?.customerId ?? null,
      subscriptionId: Item?.subscriptionId ?? null,
      trialUsed: Item?.trialUsed ?? false,
    };
  };

  return {
    getSubscription,

    async saveCustomer(companyId, customerId) {
      // Primero el camino de vuelta (cliente → empresa) y después el enlace: si se corta a medias,
      // o si otro clic ganó, solo queda un cliente de Stripe sin usar que apunta a esta empresa.
      await CustomerItem.build(PutItemCommand).item({ customerId, companyId }).send();
      const saved = await ifConditionHolds(
        SubscriptionItem.build(UpdateItemCommand)
          .item({ companyId, customerId })
          .options({ condition: { attr: 'customerId', exists: false } })
          .send(),
      );
      if (saved) return customerId;
      const { customerId: winner } = await getSubscription(companyId);
      return winner ?? customerId;
    },

    async findCompany(customerId) {
      const { Item } = await CustomerItem.build(GetItemCommand).key({ customerId }).send();
      return Item?.companyId ?? null;
    },

    async applySubscription(companyId, state) {
      const write = SubscriptionItem.build(UpdateItemCommand).item({
        companyId,
        plan: state.plan,
        interval: state.interval ?? $remove(),
        status: state.status,
        trialEndsAt: state.trialEndsAt ?? $remove(),
        currentPeriodEnd: state.currentPeriodEnd ?? $remove(),
        cancelAt: state.cancelAt ?? $remove(),
        subscriptionId: state.subscriptionId,
        // La prueba usada no se olvida.
        ...(state.trialUsed && { trialUsed: true }),
      });
      if (LIVE_STATUSES.has(state.status)) return ifConditionHolds(write.send());
      // Una suscripción que acabó solo devuelve a free si es la de la empresa.
      return ifConditionHolds(
        write
          .options({
            condition: {
              or: [
                { attr: 'subscriptionId', exists: false },
                { attr: 'subscriptionId', eq: state.subscriptionId },
              ],
            },
          })
          .send(),
      );
    },

    recordPurchase: (companyId, purchaseId, credits) =>
      absent(
        PurchaseItem.build(PutItemCommand)
          .item({ companyId, purchaseId, credits })
          .options({ condition: { attr: 'credits', exists: false } })
          .send(),
      ),

    recordNotice: (companyId, noticeId, notice: Notice) =>
      absent(
        NoticeItem.build(PutItemCommand)
          .item({
            companyId,
            noticeId,
            kind: notice.kind,
            plan: notice.plan,
            at: notice.kind === 'TrialWillEnd' ? notice.trialEndsAt : notice.attemptedAt,
          })
          .options({ condition: { attr: 'kind', exists: false } })
          .send(),
      ),

    async setPlan(companyId, plan) {
      // Sin periodo ni prueba: el relay publica PlanChanged como con Stripe. Un plan a mano no es
      // una suscripción de Stripe: se olvida la que hubiera (si no, pagar quedaría bloqueado por
      // una que ya acabó). El cliente de Stripe se queda.
      await SubscriptionItem.build(UpdateItemCommand)
        .item({
          companyId,
          plan,
          status: plan === 'free' ? 'none' : 'active',
          interval: $remove(),
          trialEndsAt: $remove(),
          currentPeriodEnd: $remove(),
          cancelAt: $remove(),
          subscriptionId: $remove(),
        })
        .send();
    },

    async isEventHandled(eventId) {
      const { Item } = await StripeEventItem.build(GetItemCommand).key({ eventId }).send();
      return Item !== undefined;
    },

    async markEventHandled(eventId) {
      const expiresAt = Math.floor(Date.now() / 1000) + HANDLED_DAYS * 24 * 3600;
      await StripeEventItem.build(PutItemCommand).item({ eventId, expiresAt }).send();
    },
  };
}
