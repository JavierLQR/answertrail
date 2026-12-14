// Los tipos del dominio de billing: la suscripción de cada empresa, lo que guarda la tabla y lo que
// se usa de Stripe. Ningún otro servicio habla con Stripe (diseño · Planes y cobros).
import type { Interval, Plan, SubscriptionStatus } from '@answertrail/contracts';
import type Stripe from 'stripe';

/** Los estados en que una suscripción da su plan (past_due: Stripe aún reintenta el cobro). */
export const LIVE_STATUSES: ReadonlySet<SubscriptionStatus> = new Set([
  'trialing',
  'active',
  'past_due',
]);

/** La suscripción de una empresa. Sin ficha, está en free, sin cliente de Stripe. */
export type Subscription = {
  plan: Plan;
  interval: Interval | null;
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  /** Cancelada desde el portal: sigue en marcha hasta esta fecha (al acabar, Stripe la borra). */
  cancelAt: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  trialUsed: boolean;
};

/** Lo que una suscripción de Stripe deja en la ficha de la empresa. */
export type SubscriptionState = Omit<Subscription, 'customerId' | 'subscriptionId'> & {
  subscriptionId: string;
};

/** Un aviso de Stripe que acaba en correo (lo publica el relay). */
export type Notice =
  | { kind: 'TrialWillEnd'; plan: Plan; trialEndsAt: string }
  | { kind: 'PaymentFailed'; plan: Plan; attemptedAt: string };

/** Un cambio de la tabla, ya leído con su esquema: lo que mira el relay. */
export type BillingChange =
  | {
      kind: 'subscription';
      eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
      old?: SubscriptionImage;
      new?: SubscriptionImage;
    }
  | {
      kind: 'purchase';
      eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
      new?: { companyId: string; purchaseId: string; credits: number };
    }
  | {
      kind: 'notice';
      eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
      new?: { companyId: string; noticeId: string } & Notice;
    };

/** La ficha de la suscripción tal como está en la tabla: lo que falta es free. */
export type SubscriptionImage = {
  companyId: string;
  plan?: Plan;
  interval?: Interval;
  trialEndsAt?: string;
};

export type BillingStore = {
  getSubscription(companyId: string): Promise<Subscription>;
  /** Guarda el cliente de Stripe de la empresa si aún no tenía y devuelve el que quedó. */
  saveCustomer(companyId: string, customerId: string): Promise<string>;
  findCompany(customerId: string): Promise<string | null>;
  /**
   * Escribe el estado de una suscripción. Una que ya no vale (free) solo pisa la suya: el aviso
   * tardío de una suscripción vieja no le quita el plan a la nueva. false si no escribió nada.
   */
  applySubscription(companyId: string, state: SubscriptionState): Promise<boolean>;
  /** Apunta la compra del paquete una sola vez por sesión de Checkout. */
  recordPurchase(companyId: string, purchaseId: string, credits: number): Promise<void>;
  /** Apunta un aviso una sola vez por evento de Stripe. */
  recordNotice(companyId: string, noticeId: string, notice: Notice): Promise<void>;
  isEventHandled(eventId: string): Promise<boolean>;
  markEventHandled(eventId: string): Promise<void>;
};

/** Lo que billing usa de Stripe: src/stripe.ts lo hace con el SDK; los tests, con uno de mentira. */
export type StripeApi = {
  /** El evento de un webhook, si la firma es buena (si no, lanza). */
  verifyEvent(payload: string, signature: string): Stripe.Event;
  createCustomer(companyId: string): Promise<string>;
  /** El precio activo con esa lookup_key (los crea scripts/stripe-setup.sh), o null. */
  priceId(lookupKey: string): Promise<string | null>;
  checkoutUrl(params: Stripe.Checkout.SessionCreateParams): Promise<string>;
  portalUrl(customerId: string, returnUrl: string): Promise<string>;
  getSubscription(subscriptionId: string): Promise<Stripe.Subscription>;
};

export type BillingDeps = BillingStore & {
  /** Stripe, o null si no hay claves: todo sigue en free y el plan se cambia a mano. */
  stripe(): Promise<StripeApi | null>;
  /** La web, para volver de Checkout y del portal. */
  webUrl: string;
  now(): Date;
};
