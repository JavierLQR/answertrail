// El envío del webhook: cuando una persona aprueba un cuestionario, se avisa a la URL de su empresa
// con un POST firmado. Si no lo acepta (2xx), el aviso vuelve a la cola y se reintenta más tarde,
// cada vez esperando el doble; tras el último intento, SQS lo pasa a la DLQ. Cada intento se apunta.
import type { Principal } from '@answertrail/auth';
import type { ReceivedEvent, WebhookDeliveries } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import { retryDelaySeconds, signatureHeader } from './signature';
import { activeSecrets, type Subscription } from './webhook';

/** Intentos antes de rendirse. Es el max_receive_count de la cola del sender (Terraform). */
export const MAX_ATTEMPTS = 10;

/** El registro de entregas se borra solo a los 30 días (TTL). */
const DELIVERY_TTL_SECONDS = 30 * 24 * 3600;

/** Lo que pasó con un POST: su código, o el error si el receptor no llegó a responder. */
export type PostResult = { status: number | null; error: string | null; durationMs: number };

/** Un intento de entrega, tal cual se guarda (DELIVERY#<ulid>, solo se añade). */
export type DeliveryRecord = {
  companyId: string;
  deliveryId: string;
  eventType: string;
  questionnaireId: string | null;
  webhookId: string;
  attempt: number;
  status: number | null;
  durationMs: number;
  error: string | null;
  url: string;
  createdAt: string;
  expiresAt: number;
};

export interface SenderDeps {
  getSubscription(companyId: string): Promise<Subscription | undefined>;
  post(url: string, headers: Record<string, string>, body: string): Promise<PostResult>;
  saveDelivery(record: Omit<DeliveryRecord, 'deliveryId'>): Promise<void>;
  /** N2: las últimas entregas de la empresa, la más nueva primero. */
  listDeliveries(companyId: string): Promise<DeliveryRecord[]>;
  now(): Date;
}

/** El aviso no se entregó: ya se escondió en la cola el tiempo que toca (`retryInSeconds`). */
export class WebhookNotDelivered extends Error {
  override readonly name = 'WebhookNotDelivered';

  constructor(
    readonly attempt: number,
    readonly retryInSeconds: number,
    readonly result: PostResult,
  ) {
    super(`El webhook no se entregó en el intento ${attempt}: ${result.status ?? result.error}`);
  }
}

const delivered = ({ status }: PostResult) => status !== null && status >= 200 && status < 300;

/**
 * Envía el aviso de un cuestionario aprobado. El webhook-id es el eventId: el mismo en cada
 * reintento, así el receptor ignora los repetidos. La hora y la firma son las de cada intento.
 */
export async function sendWebhook(
  event: ReceivedEvent<'QuestionnaireApproved'>,
  delivery: Pick<Delivery, 'receiveCount' | 'retryIn'>,
  deps: SenderDeps,
): Promise<'delivered' | 'no-webhook'> {
  const subscription = await deps.getSubscription(event.companyId);
  if (!subscription) return 'no-webhook';

  const now = deps.now();
  const timestamp = Math.floor(now.getTime() / 1000);
  const { type, eventId: id, occurredAt } = event;
  // El cuerpo es el texto exacto que se firma y se envía, y el contrato con la empresa (ADR 0011):
  // solo el id del cuestionario, aunque el evento interno traiga más (fileName, fase 4).
  const data = { questionnaireId: event.data.questionnaireId };
  const body = JSON.stringify({ type, id, occurredAt, data });
  const result = await deps.post(
    subscription.url,
    {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signatureHeader(activeSecrets(subscription, now), id, timestamp, body),
      'webhook-event': type,
    },
    body,
  );

  const attempt = delivery.receiveCount;
  await deps.saveDelivery({
    companyId: event.companyId,
    eventType: type,
    questionnaireId: data.questionnaireId,
    webhookId: id,
    attempt,
    ...result,
    url: subscription.url,
    createdAt: now.toISOString(),
    expiresAt: timestamp + DELIVERY_TTL_SECONDS,
  });
  if (delivered(result)) return 'delivered';

  // En el último intento no se espera: el mensaje vuelve ya, y SQS lo pasa a la DLQ.
  const retryInSeconds = attempt >= MAX_ATTEMPTS ? 0 : retryDelaySeconds(attempt);
  await delivery.retryIn(retryInSeconds);
  throw new WebhookNotDelivered(attempt, retryInSeconds, result);
}

/** GET /webhook/deliveries: las últimas entregas de la empresa de quien llama. */
export async function getDeliveries(
  principal: Principal,
  deps: Pick<SenderDeps, 'listDeliveries'>,
): Promise<WebhookDeliveries> {
  const records = await deps.listDeliveries(principal.companyId);
  return {
    items: records.map((record) => ({
      deliveryId: record.deliveryId,
      eventType: record.eventType,
      questionnaireId: record.questionnaireId,
      webhookId: record.webhookId,
      attempt: record.attempt,
      status: record.status,
      durationMs: record.durationMs,
      error: record.error,
      url: record.url,
      createdAt: record.createdAt,
    })),
  };
}
