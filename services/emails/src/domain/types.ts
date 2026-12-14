import type { MemberRole } from '@answertrail/contracts';

/** La copia de un contacto que guarda emails (de UserJoined): nunca le pregunta a accounts. */
export type Contact = {
  companyId: string;
  userId: string;
  email: string;
  name: string;
  role: MemberRole;
  /** Si se dio de baja de los correos opcionales, cuándo. */
  unsubscribedAt?: string;
};

export type SendStatus = 'SENDING' | 'SENT' | 'SANDBOX' | 'SKIPPED' | 'FAILED';

/** Un correo de un evento (SEND#<eventId>): primero se reserva (SENDING), luego su resultado. */
export type SendRecord = {
  companyId: string;
  eventId: string;
  template:
    'invitation' | 'questionnaire-ready' | 'trial-ending' | 'payment-failed' | 'quota-warning';
  to: string;
  status: SendStatus;
  /** Por qué no salió: no-key, no-contact, unsubscribed, o el error de Brevo. */
  reason?: string;
  messageId?: string;
  createdAt: string;
  expiresAt: number;
};

/** Lo que se le pide a Brevo. */
export type OutgoingEmail = {
  to: { email: string; name?: string };
  subject: string;
  html: string;
  /** Solo en los opcionales: va en List-Unsubscribe. */
  unsubscribeUrl?: string;
  /** Un UUID fijo por evento: Brevo no procesa dos veces el mismo (30 minutos). */
  idempotencyKey: string;
};

export type SendResult =
  { status: 'SENT' | 'SANDBOX'; messageId?: string } | { status: 'SKIPPED'; reason: 'no-key' };

/** Brevo dijo que no y repetir no lo arregla (un 4xx): se apunta FAILED y no se reintenta. */
export class PermanentEmailError extends Error {
  override readonly name = 'PermanentEmailError';

  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface EmailsDeps {
  saveContact(contact: Omit<Contact, 'unsubscribedAt'>): Promise<void>;
  /** Lo deja como quitado (una lápida): un UserJoined que llegue tarde no lo vuelve a dar de alta. */
  removeContact(companyId: string, userId: string, removedAt: string): Promise<void>;
  getContact(companyId: string, userId: string): Promise<Contact | undefined>;
  /** Los admins de la empresa que siguen en ella (los avisos del plan van a ellos). */
  listAdmins(companyId: string): Promise<Contact[]>;
  /**
   * Reserva el correo de un evento: `claimed` si es nuestro, `done` si ya se envió (o se decidió no
   * enviarlo) y `busy` si otro lo está enviando; una reserva SENDING más vieja que `staleBefore` se
   * retoma (quien la tenía murió por el camino).
   */
  claimSend(record: SendRecord, staleBefore: string): Promise<'claimed' | 'done' | 'busy'>;
  finishSend(
    companyId: string,
    eventId: string,
    outcome: { status: SendStatus; reason?: string; messageId?: string },
  ): Promise<void>;
  releaseSend(companyId: string, eventId: string): Promise<void>;
  send(email: OutgoingEmail): Promise<SendResult>;
  /** El enlace de baja de un contacto (lee el secreto: solo se pide para los opcionales). */
  unsubscribeUrl(companyId: string, userId: string): Promise<string>;
  /** La web, para los enlaces de los correos. */
  webUrl: string;
  now(): Date;
}
