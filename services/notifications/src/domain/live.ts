// notifications/live: los eventos que la web enseña, convertidos en avisos delgados para Pusher (qué
// cambió, no el contenido: la web lo trae con su GET), al canal de la empresa del evento.
import { companyChannel, type LiveMessage, type ReceivedEvent } from '@answertrail/contracts';

export type LiveEvent =
  | ReceivedEvent<'DocumentReceived'>
  | ReceivedEvent<'DocumentTextExtracted'>
  | ReceivedEvent<'DocumentIndexingProgress'>
  | ReceivedEvent<'DocumentIndexed'>
  | ReceivedEvent<'DocumentFailed'>
  | ReceivedEvent<'QuestionnaireReceived'>
  | ReceivedEvent<'QuestionnaireParsed'>
  | ReceivedEvent<'QuestionAnswered'>
  | ReceivedEvent<'QuestionDelayed'>
  | ReceivedEvent<'QuestionnaireReady'>
  | ReceivedEvent<'QuestionnaireApproved'>
  | ReceivedEvent<'QuestionnaireFailed'>
  | ReceivedEvent<'QuestionnaireSubmitted'>
  | ReceivedEvent<'QuestionnaireOutOfQuota'>
  | ReceivedEvent<'QuotaWarning'>;

export interface LiveDeps {
  /** Manda el aviso; si Pusher no está o no lo acepta, lo descarta (los avisos en vivo caducan). */
  send(channel: string, message: LiveMessage): Promise<'sent' | 'dropped'>;
}

/** El motivo cabe en un aviso: Pusher no admite más de 10 KB por mensaje. */
const short = (reason: string) => reason.slice(0, 500);

export function toLiveMessage(event: LiveEvent): LiveMessage {
  switch (event.type) {
    case 'DocumentReceived':
      return { kind: 'document', documentId: event.data.documentId, status: 'EXTRACTING' };
    case 'QuestionnaireReceived':
      return {
        kind: 'questionnaire',
        questionnaireId: event.data.questionnaireId,
        status: 'PARSING',
      };
    case 'DocumentTextExtracted':
      return { kind: 'document', documentId: event.data.documentId, status: 'INDEXING' };
    case 'DocumentIndexingProgress': {
      const { documentId, done, total, waitingUntil } = event.data;
      return { kind: 'document', documentId, status: 'INDEXING', done, total, waitingUntil };
    }
    case 'DocumentIndexed':
      return { kind: 'document', documentId: event.data.documentId, status: 'READY' };
    case 'DocumentFailed': {
      const { documentId, reason } = event.data;
      return { kind: 'document', documentId, status: 'FAILED', reason: short(reason) };
    }
    case 'QuestionnaireParsed': {
      const { questionnaireId, total } = event.data;
      return { kind: 'questionnaire', questionnaireId, status: 'ANSWERING', total };
    }
    case 'QuestionAnswered': {
      const { questionnaireId, questionId, status } = event.data;
      return { kind: 'question', questionnaireId, questionId, status };
    }
    case 'QuestionDelayed': {
      const { questionnaireId, questionId, nextAttemptAt } = event.data;
      return { kind: 'question', questionnaireId, questionId, status: 'WAITING', nextAttemptAt };
    }
    case 'QuestionnaireReady': {
      const { questionnaireId, toReview } = event.data;
      return { kind: 'questionnaire', questionnaireId, status: 'READY', toReview };
    }
    case 'QuestionnaireApproved':
      return {
        kind: 'questionnaire',
        questionnaireId: event.data.questionnaireId,
        status: 'APPROVED',
      };
    case 'QuestionnaireFailed': {
      const { questionnaireId, reason } = event.data;
      return { kind: 'questionnaire', questionnaireId, status: 'FAILED', reason: short(reason) };
    }
    // La saga del cupo (fase 3): esperando cupo, o sin él.
    case 'QuestionnaireSubmitted':
      return {
        kind: 'questionnaire',
        questionnaireId: event.data.questionnaireId,
        status: 'SUBMITTED',
      };
    case 'QuestionnaireOutOfQuota':
      return {
        kind: 'questionnaire',
        questionnaireId: event.data.questionnaireId,
        status: 'NO_QUOTA',
      };
    case 'QuotaWarning':
      return { kind: 'usage', used: event.data.used, limit: event.data.limit };
  }
}

export function forward(event: LiveEvent, deps: LiveDeps): Promise<'sent' | 'dropped'> {
  return deps.send(companyChannel(event.companyId), toLiveMessage(event));
}
