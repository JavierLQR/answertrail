// El consumer de emails: guarda los contactos (UserJoined, UserRemoved) y envía los correos
// (UserInvited, QuestionnaireReady y, desde la fase 3, los avisos del plan a cada admin). Cada
// correo sale una sola vez aunque el evento llegue repetido: se reserva antes de enviarlo
// (SEND#<eventId>, o SEND#<eventId>:<userId> si va a varios), se manda con una clave de
// idempotencia fija (Brevo no repite uno ya aceptado) y se apunta cómo acabó.
import { createHash } from 'node:crypto';
import type { ReceivedEvent } from '@answertrail/contracts';
import type { Delivery } from '@answertrail/contracts/bus';

import { invitationEmail } from '../templates/invitation';
import type { Email } from '../templates/layout';
import { paymentFailedEmail, quotaWarningEmail, trialEndingEmail } from '../templates/plan';
import { questionnaireReadyEmail } from '../templates/questionnaire-ready';
import {
  type Contact,
  type EmailsDeps,
  PermanentEmailError,
  type SendRecord,
  type SendResult,
} from './types';

type PlanEvent =
  ReceivedEvent<'TrialWillEnd'> | ReceivedEvent<'PaymentFailed'> | ReceivedEvent<'QuotaWarning'>;

export type EmailsEvent =
  | ReceivedEvent<'UserInvited'>
  | ReceivedEvent<'UserJoined'>
  | ReceivedEvent<'UserRemoved'>
  | ReceivedEvent<'QuestionnaireReady'>
  | PlanEvent;

type Attempt = Pick<Delivery, 'retryIn' | 'receiveCount'>;
type Template = SendRecord['template'];
/** De qué es un correo: la empresa y el evento (o el evento y su destinatario, si va a varios). */
type SendRef = { companyId: string; eventId: string };

const PLAN_TEMPLATES = {
  TrialWillEnd: 'trial-ending',
  PaymentFailed: 'payment-failed',
  QuotaWarning: 'quota-warning',
} as const satisfies Record<PlanEvent['type'], Template>;

/** El registro de envíos se borra solo a los 90 días (TTL). */
const SEND_TTL_SECONDS = 90 * 24 * 3600;
/** Una reserva sin terminar de hace más de esto es de un envío que murió (el timeout es 30 s). */
const STALE_MS = 2 * 60 * 1000;
/** Lo que se espera, una vez, a que llegue el UserJoined de quien subió un cuestionario. */
const CONTACT_WAIT_SECONDS = 120;

/** Con Brevo caído o con límite: 1 min, 2 min, 4 min… hasta 1 hora entre intentos. */
const retryDelaySeconds = (receiveCount: number) => Math.min(60 * 2 ** (receiveCount - 1), 3600);

/** Un UUID (v4 de forma) fijo por evento: lo que Brevo admite como clave de idempotencia. */
function idempotencyKeyFor(companyId: string, eventId: string): string {
  const hex = createHash('sha256').update(`${companyId}:${eventId}`).digest('hex');
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Atiende un evento y dice qué pasó (para el log): el estado del correo, o qué se hizo. */
export async function handleEvent(
  event: EmailsEvent,
  delivery: Attempt,
  deps: EmailsDeps,
): Promise<string> {
  const { companyId } = event;
  switch (event.type) {
    case 'UserJoined': {
      const { userId, email, name, role } = event.data;
      await deps.saveContact({ companyId, userId, email, name, role });
      return 'contact-saved';
    }
    case 'UserRemoved':
      await deps.removeContact(companyId, event.data.userId, deps.now().toISOString());
      return 'contact-removed';
    case 'UserInvited': {
      const { email, role, expiresAt, inviterName, companyName } = event.data;
      // Llegó tarde a la cola (una DLQ que se vuelve a procesar): el enlace ya no sirve.
      if (new Date(expiresAt) <= deps.now()) {
        return skipOnce(event, 'invitation', email, 'expired', delivery, deps);
      }
      const loginUrl = `${deps.webUrl}/login`;
      const message = invitationEmail({ inviterName, companyName, role, expiresAt, loginUrl });
      return deliver(event, 'invitation', { email }, message, undefined, delivery, deps);
    }
    case 'QuestionnaireReady': {
      // A quien lo subió (el actor del evento), si es un contacto.
      const contact = event.actorId ? await deps.getContact(companyId, event.actorId) : undefined;
      if (!contact) {
        // Su UserJoined puede venir detrás (otra cola, otro orden): se le espera una vez.
        if (event.actorId && delivery.receiveCount === 1) {
          await delivery.retryIn(CONTACT_WAIT_SECONDS);
          throw new Error('Se espera el UserJoined de quien subió el cuestionario');
        }
        return skipOnce(event, 'questionnaire-ready', '', 'no-contact', delivery, deps);
      }
      const unsubscribeUrl = await deps.unsubscribeUrl(companyId, contact.userId);
      const message = questionnaireReadyEmail({
        name: contact.name,
        answered: event.data.answered,
        toReview: event.data.toReview,
        questionnaireUrl: `${deps.webUrl}/questionnaire?id=${encodeURIComponent(event.data.questionnaireId)}`,
        unsubscribeUrl,
      });
      const to = { email: contact.email, name: contact.name };
      return deliver(
        event,
        'questionnaire-ready',
        to,
        message,
        { contact, unsubscribeUrl },
        delivery,
        deps,
      );
    }
    case 'TrialWillEnd':
    case 'PaymentFailed':
    case 'QuotaWarning':
      return toAdmins(event, delivery, deps);
  }
}

/**
 * Los avisos del plan, a cada admin: cada correo con su reserva y su clave (por el evento y la
 * persona), así un reintento no le reenvía el correo a quien ya lo recibió.
 */
async function toAdmins(event: PlanEvent, delivery: Attempt, deps: EmailsDeps): Promise<string> {
  const template = PLAN_TEMPLATES[event.type];
  const admins = await deps.listAdmins(event.companyId);
  if (admins.length === 0) {
    // Los UserJoined de los admins pueden venir detrás (otra cola, otro orden): se espera una vez.
    if (delivery.receiveCount === 1) {
      await delivery.retryIn(CONTACT_WAIT_SECONDS);
      throw new Error('Se esperan los UserJoined de los admins');
    }
    return skipOnce(event, template, '', 'no-contact', delivery, deps);
  }
  const planUrl = `${deps.webUrl}/settings/plan`;
  const outcomes: string[] = [];
  for (const contact of admins) {
    const send = { companyId: event.companyId, eventId: `${event.eventId}:${contact.userId}` };
    const to = { email: contact.email, name: contact.name };
    const { name } = contact;
    if (event.type === 'QuotaWarning') {
      const unsubscribeUrl = await deps.unsubscribeUrl(event.companyId, contact.userId);
      const message = quotaWarningEmail({ name, ...event.data, planUrl, unsubscribeUrl });
      const optional = { contact, unsubscribeUrl };
      outcomes.push(await deliver(send, template, to, message, optional, delivery, deps));
      continue;
    }
    const message =
      event.type === 'TrialWillEnd'
        ? trialEndingEmail({ name, ...event.data, planUrl })
        : paymentFailedEmail({ name, ...event.data, planUrl });
    outcomes.push(await deliver(send, template, to, message, undefined, delivery, deps));
  }
  return outcomes.join(',');
}

/** La reserva del correo de este evento; `busy` espera un minuto y se reintenta. */
async function claim(
  event: SendRef,
  template: Template,
  to: string,
  delivery: Attempt,
  deps: EmailsDeps,
): Promise<boolean> {
  const now = deps.now();
  const record: SendRecord = {
    companyId: event.companyId,
    eventId: event.eventId,
    template,
    to,
    status: 'SENDING',
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + SEND_TTL_SECONDS,
  };
  const staleBefore = new Date(now.getTime() - STALE_MS).toISOString();
  const claimed = await deps.claimSend(record, staleBefore);
  if (claimed === 'busy') {
    await delivery.retryIn(60);
    throw new Error('Otro envío de este evento está en curso');
  }
  return claimed === 'claimed';
}

async function deliver(
  event: SendRef,
  template: Template,
  to: { email: string; name?: string },
  message: Email,
  optional: { contact: Contact; unsubscribeUrl: string } | undefined,
  delivery: Attempt,
  deps: EmailsDeps,
): Promise<string> {
  // Lo opcional no le llega a quien se dio de baja; lo esencial (la invitación), siempre.
  if (message.optional && optional?.contact.unsubscribedAt) {
    return skipOnce(event, template, to.email, 'unsubscribed', delivery, deps);
  }
  if (!(await claim(event, template, to.email, delivery, deps))) return 'duplicate';
  const { companyId, eventId } = event;
  let result: SendResult;
  try {
    result = await deps.send({
      to,
      subject: message.subject,
      html: message.html,
      unsubscribeUrl: message.optional ? optional?.unsubscribeUrl : undefined,
      idempotencyKey: idempotencyKeyFor(companyId, eventId),
    });
  } catch (error) {
    if (error instanceof PermanentEmailError) {
      await deps.finishSend(companyId, eventId, { status: 'FAILED', reason: error.message });
      return 'FAILED';
    }
    // Brevo caído o con límite: sin reserva, el evento vuelve más tarde (cada vez el doble).
    await deps.releaseSend(companyId, eventId);
    await delivery.retryIn(retryDelaySeconds(delivery.receiveCount));
    throw error;
  }
  // Brevo ya lo aceptó: si apuntarlo falla, la reserva se queda (no se suelta) y el reintento
  // espera; si se retoma pasados 2 minutos, la clave de idempotencia evita que salga dos veces.
  await deps.finishSend(companyId, eventId, result);
  return result.status;
}

/** Un correo que no sale (caducado, sin contacto o dado de baja): también queda apuntado, una vez. */
async function skipOnce(
  event: SendRef,
  template: Template,
  to: string,
  reason: string,
  delivery: Attempt,
  deps: EmailsDeps,
): Promise<string> {
  if (!(await claim(event, template, to, delivery, deps))) return 'duplicate';
  await deps.finishSend(event.companyId, event.eventId, { status: 'SKIPPED', reason });
  return 'SKIPPED';
}
