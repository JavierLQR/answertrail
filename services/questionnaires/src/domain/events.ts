// Las reglas del relay de questionnaires: qué cambio de la tabla publica qué evento. El sobre, la
// validación y la publicación los pone createRelay.
import type { OutgoingEvent } from '@answertrail/contracts';

import type { QuestionnaireChange, QuestionnaireRecord } from './types';

export function questionnaireEvents(change: QuestionnaireChange): OutgoingEvent[] {
  if (change.kind === 'question') return questionEvents(change);

  // La cabecera publica cuando cambia de estado y (fase 4) cuando alguien descarga el Excel; los
  // cambios del contador no son noticia.
  const { old, new: current } = change;
  if (change.eventName !== 'MODIFY' || !old || !current) return [];
  const exported =
    current.lastExportedAt && current.lastExportedAt !== old.lastExportedAt
      ? [
          {
            type: 'QuestionnaireExported' as const,
            companyId: current.companyId,
            actorId: current.lastExportedBy ?? null,
            correlationId: current.correlationId,
            data: { questionnaireId: current.questionnaireId, fileName: current.fileName },
          },
        ]
      : [];
  if (old.status === current.status) return exported;
  return [...statusEvents(current), ...exported];
}

/**
 * Una pregunta sale a responderse cuando hay cupo: al pasar de retenida (HELD) a PENDING (o al
 * crearse ya en PENDING, como antes de la fase 3). Y (fase 4) una persona la revisa: un reviewedAt
 * nuevo. Sus demás cambios (la respuesta de la IA) no publican nada.
 */
function questionEvents(change: Extract<QuestionnaireChange, { kind: 'question' }>) {
  const question = change.new;
  if (!question) return [];
  const reviewed = question.reviewedAt && question.reviewedAt !== change.old?.reviewedAt;
  if (change.eventName === 'MODIFY' && reviewed) {
    return [
      {
        type: 'QuestionReviewed' as const,
        companyId: question.companyId,
        actorId: question.reviewedBy ?? null,
        correlationId: question.correlationId,
        data: {
          questionnaireId: question.questionnaireId,
          questionId: question.questionId,
          row: question.row,
          ...(question.fileName && { fileName: question.fileName }),
        },
      },
    ];
  }
  const released = change.eventName === 'MODIFY' && change.old?.status === 'HELD';
  const created = change.eventName === 'INSERT';
  if (question.status !== 'PENDING' || (!released && !created)) return [];
  return [
    {
      type: 'QuestionReceived' as const,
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

/** Lo que publica la cabecera al cambiar de estado. */
function statusEvents(current: QuestionnaireRecord): OutgoingEvent[] {
  const envelope = {
    companyId: current.companyId,
    actorId: current.uploadedBy,
    correlationId: current.correlationId,
  };
  const { questionnaireId, fileName } = current;
  switch (current.status) {
    case 'PARSING':
      return [{ ...envelope, type: 'QuestionnaireReceived', data: { questionnaireId, fileName } }];
    case 'SUBMITTED':
      // Leído, o reintentado tras quedarse sin cupo: usage reserva y contesta.
      return [
        {
          ...envelope,
          type: 'QuestionnaireSubmitted',
          data: { questionnaireId, questions: current.total },
        },
      ];
    case 'NO_QUOTA':
      return [
        { ...envelope, type: 'QuestionnaireOutOfQuota', data: { questionnaireId, fileName } },
      ];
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
            fileName,
          },
        },
      ];
    case 'APPROVED':
      return [
        {
          ...envelope,
          actorId: current.approvedBy ?? current.uploadedBy, // quien lo aprobó
          type: 'QuestionnaireApproved',
          data: { questionnaireId, fileName },
        },
      ];
    case 'FAILED':
      return [
        {
          ...envelope,
          type: 'QuestionnaireFailed',
          data: { questionnaireId, reason: current.failureReason ?? '', fileName },
        },
      ];
    default:
      return [];
  }
}
