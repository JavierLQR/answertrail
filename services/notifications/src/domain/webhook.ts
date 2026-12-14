// El webhook de cada empresa (solo admin): a qué URL se le avisa y con qué secretos se firma. Se
// guarda en SSM, un SecureString por empresa (diseño · notifications).
import { isIP } from 'node:net';
import type { Principal } from '@answertrail/auth';
import type {
  OutgoingEvent,
  WebhookBody,
  WebhookResponse,
  WebhookSaved,
  WebhookView,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';
import { z } from 'zod';

import { bareHost, isLocalstackHost, isPrivateAddress } from './addresses';

/** Lo que se guarda en SSM. El secreto más nuevo, primero. */
export const Subscription = z.object({
  url: z.string(),
  secrets: z
    .array(
      z.object({
        value: z.string(),
        createdAt: z.iso.datetime(),
        /** Solo el anterior, tras rotar: hasta entonces también firma. */
        expiresAt: z.iso.datetime().optional(),
      }),
    )
    .min(1),
});
export type Subscription = z.infer<typeof Subscription>;

export interface WebhookDeps {
  /**
   * Publica un evento para el historial (fase 4). De mejor esfuerzo: el cambio ya está hecho, así
   * que si el bus falla se apunta en el log y no rompe la petición.
   */
  publish(event: OutgoingEvent): Promise<void>;
  getSubscription(companyId: string): Promise<Subscription | undefined>;
  /** La crea solo si no hay ninguna: false si otra petición la creó antes. */
  createSubscription(companyId: string, subscription: Subscription): Promise<boolean>;
  saveSubscription(companyId: string, subscription: Subscription): Promise<void>;
  /** false si no había ninguna que borrar. */
  deleteSubscription(companyId: string): Promise<boolean>;
  /** Un secreto nuevo: "whsec_" y 24 bytes al azar en base64 (Standard Webhooks). */
  newSecret(): string;
  now(): Date;
  /** En dev: vale http, y los dominios de LocalStack (*.localstack.cloud). */
  allowLocal: boolean;
}

/** Cuánto sigue firmando el secreto anterior tras rotar: lo que tiene la empresa para cambiarlo. */
const PREVIOUS_SECRET_MS = 24 * 3600 * 1000;

const notFound = () =>
  new HttpError(404, 'webhook-not-found', 'Tu empresa no tiene un webhook configurado');
const invalidUrl = (message: string) => new HttpError(422, 'invalid-webhook-url', message);

/** Los secretos que firman ahora, el más nuevo primero. */
export function activeSecrets(subscription: Subscription, now: Date): string[] {
  return subscription.secrets
    .filter(({ expiresAt }) => !expiresAt || new Date(expiresAt) > now)
    .map(({ value }) => value);
}

/**
 * ¿Se puede avisar a esta URL? https (en dev también http), y nunca a localhost ni a una IP
 * privada; los dominios de LocalStack solo en dev. Un dominio normal se vuelve a mirar al enviar,
 * con la dirección a la que resuelve (el DNS puede cambiar después).
 */
export function checkWebhookUrl(raw: string, allowLocal: boolean): void {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && !(allowLocal && url.protocol === 'http:')) {
    throw invalidUrl('La URL del webhook tiene que ser https');
  }
  // new URL() ya normaliza las IPs raras (127.1, 2130706433): llegan como 127.0.0.1. Sin el punto
  // final: "localhost." es localhost.
  const host = bareHost(url.hostname.replace(/^\[|\]$/g, ''));
  if (isLocalstackHost(host)) {
    if (allowLocal) return;
    throw invalidUrl('Los dominios de LocalStack solo valen en desarrollo');
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (isIP(host) && isPrivateAddress(host))
  ) {
    throw invalidUrl('La URL del webhook no puede apuntar a una dirección privada');
  }
}

function toView(subscription: Subscription, now: Date): WebhookView {
  const [current, previous] = subscription.secrets as [
    Subscription['secrets'][number],
    Subscription['secrets'][number]?,
  ];
  const previousExpiresAt = previous?.expiresAt;
  return {
    url: subscription.url,
    secretPrefix: `${current.value.slice(0, 10)}…`,
    secretCreatedAt: current.createdAt,
    previousSecretExpiresAt:
      previousExpiresAt && new Date(previousExpiresAt) > now ? previousExpiresAt : null,
  };
}

/** GET /webhook. */
export async function getWebhook(
  principal: Principal,
  deps: WebhookDeps,
): Promise<WebhookResponse> {
  const subscription = await deps.getSubscription(principal.companyId);
  return { webhook: subscription ? toView(subscription, deps.now()) : null };
}

// ponytail: leer, cambiar y guardar en SSM no es atómico; dos admins a la vez (cambiar la URL y
// rotar) se pisan y gana el último. Un parámetro con versión condicionada si llega a pasar.

/** El historial (fase 4): quién guardó, quitó o rotó el webhook. Nunca lleva el secreto. */
const announce = (
  principal: Principal,
  action: 'saved' | 'deleted' | 'secret-rotated',
  url: string | null,
  deps: WebhookDeps,
) =>
  deps.publish({
    type: 'WebhookChanged',
    companyId: principal.companyId,
    actorId: principal.userId,
    correlationId: `webhook:${principal.companyId}`,
    data: { action, url },
  });

/** PUT /webhook: la primera vez crea el secreto y lo devuelve; después solo cambia la URL. */
export async function saveWebhook(
  principal: Principal,
  body: WebhookBody,
  deps: WebhookDeps,
): Promise<WebhookSaved> {
  checkWebhookUrl(body.url, deps.allowLocal);
  const now = deps.now();
  const { companyId } = principal;
  const current = await deps.getSubscription(companyId);
  if (!current) {
    const secret = deps.newSecret();
    const created: Subscription = {
      url: body.url,
      secrets: [{ value: secret, createdAt: now.toISOString() }],
    };
    // Sin pisar: si otra pestaña la acaba de crear, su secreto es el que vale y aquí solo cambia
    // la URL (sin enseñar un secreto que nunca firmaría).
    if (await deps.createSubscription(companyId, created)) {
      await announce(principal, 'saved', body.url, deps);
      return { webhook: toView(created, now), secret };
    }
  }
  const existing = current ?? (await deps.getSubscription(companyId));
  if (!existing) throw notFound(); // la borraron entre medias
  const subscription: Subscription = { ...existing, url: body.url };
  await deps.saveSubscription(companyId, subscription);
  await announce(principal, 'saved', body.url, deps);
  return { webhook: toView(subscription, now), secret: null };
}

/**
 * DELETE /webhook: deja de avisar. Borrar dos veces da lo mismo (y el historial lo cuenta una). La
 * URL que se quita va al historial si se puede leer; si SSM o KMS fallan, se borra igual: es la
 * salida cuando leerla no funciona.
 */
export async function deleteWebhook(principal: Principal, deps: WebhookDeps): Promise<void> {
  const { companyId } = principal;
  const url = await deps.getSubscription(companyId).then(
    (subscription) => subscription?.url ?? null,
    () => null,
  );
  if (await deps.deleteSubscription(companyId)) await announce(principal, 'deleted', url, deps);
}

/**
 * POST /webhook/secret: un secreto nuevo, que firma desde ya y se devuelve esta única vez. El que
 * firmaba hasta ahora sigue 24 horas más (los avisos llevan las dos firmas), así la empresa cambia
 * el suyo sin perder ninguno. Uno más viejo, si quedaba, deja de firmar.
 */
export async function rotateSecret(principal: Principal, deps: WebhookDeps): Promise<WebhookSaved> {
  const current = await deps.getSubscription(principal.companyId);
  if (!current) throw notFound();
  const now = deps.now();
  const [previous] = activeSecrets(current, now);
  const secret = deps.newSecret();
  const subscription: Subscription = {
    url: current.url,
    secrets: [
      { value: secret, createdAt: now.toISOString() },
      ...current.secrets
        .filter(({ value }) => value === previous)
        .map(({ value, createdAt }) => ({
          value,
          createdAt,
          expiresAt: new Date(now.getTime() + PREVIOUS_SECRET_MS).toISOString(),
        })),
    ],
  };
  await deps.saveSubscription(principal.companyId, subscription);
  await announce(principal, 'secret-rotated', current.url, deps);
  return { webhook: toView(subscription, now), secret };
}
