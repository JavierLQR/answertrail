// Las reglas del relay de questionnaires: qué cambio de la tabla publica qué evento. El sobre, la
// validación y la publicación los pone createRelay.
import type { OutgoingEvent } from '@answertrail/contracts';

import type { QuestionnaireChange } from './types';

export function questionnaireEvents(change: QuestionnaireChange): OutgoingEvent[] {
  if (change.kind === 'question') {
    // Cada pregunta nueva sale a responderse. Sus cambios después (la respuesta) no publican nada.
    const question = change.new;
    if (change.eventName !== 'INSERT' || !question) return [];
    return [
      {
        type: 'QuestionReceived',
        companyId: question.companyId,
        actorId: question.uploadedBy,
        correlationId: question.correlationId,
        data: {
          questionnaireId: question.questionnaireId,
          questionId: question.questionId,
          text: question.text,
        },
      },
    ];
  }

  // La cabecera solo publica cuando cambia de estado: los cambios del contador no son noticia.
  const { old, new: current } = change;
  if (change.eventName !== 'MODIFY' || !old || !current || old.status === current.status) return [];
  const envelope = {
    companyId: current.companyId,
    actorId: current.uploadedBy,
    correlationId: current.correlationId,
  };
  const questionnaireId = current.questionnaireId;
  switch (current.status) {
    case 'PARSING':
      return [{ ...envelope, type: 'QuestionnaireReceived', data: { questionnaireId } }];
    case 'ANSWERING':
      return [
        {
          ...envelope,
          type: 'QuestionnaireParsed',
          data: { questionnaireId, total: current.total },
        },
      ];
    case 'READY':
      return [
        {
          ...envelope,
          type: 'QuestionnaireReady',
          data: {
            questionnaireId,
            answered: current.done - current.toReview,
            toReview: current.toReview,
          },
        },
      ];
    case 'APPROVED':
      return [
        {
          ...envelope,
          actorId: current.approvedBy ?? current.uploadedBy, // quien lo aprobó
          type: 'QuestionnaireApproved',
          data: { questionnaireId },
        },
      ];
    case 'FAILED':
      return [
        {
          ...envelope,
          type: 'QuestionnaireFailed',
          data: { questionnaireId, reason: current.failureReason ?? '' },
        },
      ];
    default:
      return [];
  }
}
