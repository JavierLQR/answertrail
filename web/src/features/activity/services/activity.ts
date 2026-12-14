// Las llamadas de "Ajustes → Actividad" a la API, y el historial en palabras: quién y qué, una
// frase por tipo de evento (con los datos que trae cada uno).
import {
  type AuditActor,
  type AuditEntry,
  AuditPage,
  Events,
  isSystemEvent,
  type MemberRole,
} from '@answertrail/contracts';

import { api } from '@/lib/api';
import { INTERVAL_LABELS, PLAN_LABELS } from '@/lib/plan-labels';

export function listActivity(cursor?: string): Promise<AuditPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return api(`/audit${query}`, { schema: AuditPage });
}

/** Quién lo hizo: una persona o una llave; sin nombre, una que audit no conoce. */
export function actorLabel(actor: AuditActor): string {
  if (actor.kind === 'key') return actor.name ? `La llave «${actor.name}»` : 'Una llave de API';
  return actor.name ?? 'Alguien';
}

/**
 * La columna "Quién" de una entrada. Lo que hace el sistema (o Stripe) lo firma el sistema, aunque
 * una API más vieja traiga a quien subió el archivo; lo que hace una persona sin saber quién,
 * "Alguien".
 */
export function whoLabel(entry: AuditEntry): string {
  if (isSystemEvent(entry.type)) return 'El sistema';
  return entry.actor ? actorLabel(entry.actor) : 'Alguien';
}

const ROLES: Record<MemberRole, string> = { admin: 'admin', member: 'miembro' };
const day = (iso: string) => new Date(iso).toLocaleDateString('es', { dateStyle: 'medium' });
const doc = (fileName?: string) => (fileName ? `el documento ${fileName}` : 'un documento');
const qnr = (fileName?: string) => (fileName ? `el cuestionario ${fileName}` : 'un cuestionario');
/** "del cuestionario x.xlsx" o "de un cuestionario". */
const ofQnr = (fileName?: string) =>
  fileName ? `del cuestionario ${fileName}` : 'de un cuestionario';
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Qué pasó, en una frase. Un tipo que esta versión no conoce, o unos datos que no cumplen su
 * contrato, no rompen la página: "Otro cambio (<tipo>)".
 */
export function describeEntry(entry: AuditEntry): string {
  try {
    return sentence(entry) ?? `Otro cambio (${entry.type})`;
  } catch {
    return `Otro cambio (${entry.type})`;
  }
}

function sentence({ type, data }: AuditEntry): string | undefined {
  switch (type) {
    case 'UserInvited': {
      const { email, role } = Events.UserInvited.parse(data);
      return `Invitó a ${email} como ${ROLES[role]}`;
    }
    case 'UserJoined':
      Events.UserJoined.parse(data);
      return 'Entró en el equipo';
    case 'UserRemoved':
      return `Quitó a ${Events.UserRemoved.parse(data).email} del equipo`;
    case 'InviteCancelled':
      return `Canceló la invitación de ${Events.InviteCancelled.parse(data).email}`;
    case 'ApiKeyCreated':
      return `Creó la llave «${Events.ApiKeyCreated.parse(data).name}»`;
    case 'ApiKeyDeleted':
      return `Borró la llave «${Events.ApiKeyDeleted.parse(data).name}»`;
    case 'DocumentReceived':
      return `Subió ${doc(Events.DocumentReceived.parse(data).fileName)}`;
    case 'DocumentDeleted':
      return `Borró ${doc(Events.DocumentDeleted.parse(data).fileName)}`;
    case 'DocumentFailed': {
      const { stage, reason, fileName } = Events.DocumentFailed.parse(data);
      return `No se pudo ${stage === 'indexing' ? 'indexar' : 'leer'} ${doc(fileName)}: ${reason}`;
    }
    case 'QuestionnaireReceived':
      return `Subió ${qnr(Events.QuestionnaireReceived.parse(data).fileName)}`;
    case 'QuestionnaireOutOfQuota':
      return `${capital(qnr(Events.QuestionnaireOutOfQuota.parse(data).fileName))} se quedó sin cupo`;
    case 'QuestionnaireReady': {
      const { answered, toReview, fileName } = Events.QuestionnaireReady.parse(data);
      const answeredLabel = `${answered} ${answered === 1 ? 'respondida' : 'respondidas'}`;
      return `${capital(qnr(fileName))} quedó listo: ${answeredLabel} y ${toReview} por revisar`;
    }
    case 'QuestionnaireFailed': {
      const { reason, fileName } = Events.QuestionnaireFailed.parse(data);
      return `No se pudo leer ${qnr(fileName)}: ${reason}`;
    }
    case 'QuestionReviewed': {
      const { row, fileName } = Events.QuestionReviewed.parse(data);
      return `Revisó la fila ${row} ${ofQnr(fileName)}`;
    }
    case 'QuestionnaireApproved':
      return `Aprobó ${qnr(Events.QuestionnaireApproved.parse(data).fileName)}`;
    case 'QuestionnaireExported':
      return `Descargó el Excel ${ofQnr(Events.QuestionnaireExported.parse(data).fileName)}`;
    case 'WebhookChanged': {
      const { action, url } = Events.WebhookChanged.parse(data);
      if (action === 'deleted') return 'Quitó el webhook';
      if (action === 'secret-rotated') return 'Rotó el secreto del webhook';
      return `Guardó el webhook (${url})`;
    }
    case 'PlanChanged': {
      const { plan, interval, trialEndsAt } = Events.PlanChanged.parse(data);
      const period = interval ? ` (${INTERVAL_LABELS[interval]})` : '';
      const trial = trialEndsAt ? `, en prueba hasta el ${day(trialEndsAt)}` : '';
      return `El plan pasó a ${PLAN_LABELS[plan]}${period}${trial}`;
    }
    case 'CreditsPurchased':
      return `Se compraron ${Events.CreditsPurchased.parse(data).credits} preguntas`;
    case 'TrialWillEnd': {
      const { plan, trialEndsAt } = Events.TrialWillEnd.parse(data);
      return `La prueba de ${PLAN_LABELS[plan]} termina el ${day(trialEndsAt)}`;
    }
    case 'PaymentFailed':
      return `No se pudo cobrar el plan ${PLAN_LABELS[Events.PaymentFailed.parse(data).plan]}`;
    case 'QuotaWarning': {
      const { used, limit } = Events.QuotaWarning.parse(data);
      return `Se usaron ${used} de las ${limit} preguntas del mes`;
    }
  }
}
