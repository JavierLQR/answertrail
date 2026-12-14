import { describe, expect, it } from 'vitest';

import { DocumentDeleted, DocumentFailed, DocumentReceived } from './documents';
import { AUDITED_EVENTS, Events } from './index';
import { WebhookChanged } from './notifications';
import {
  QuestionnaireApproved,
  QuestionnaireExported,
  QuestionnaireFailed,
  QuestionnaireOutOfQuota,
  QuestionnaireReady,
  QuestionnaireReceived,
  QuestionReviewed,
} from './questionnaires';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los eventos del historial (fase 4)', () => {
  it('revisar una pregunta, descargar el Excel y cambiar el webhook', () => {
    expect(Events.QuestionReviewed).toBe(QuestionReviewed);
    expect(Events.QuestionnaireExported).toBe(QuestionnaireExported);
    expect(Events.WebhookChanged).toBe(WebhookChanged);
    const reviewed = { questionnaireId: QNR, questionId: '0007', row: 8, fileName: 'seg.xlsx' };
    expect(QuestionReviewed.parse(reviewed)).toEqual(reviewed);
    expect(QuestionnaireExported.parse({ questionnaireId: QNR })).toEqual({
      questionnaireId: QNR,
    });
    for (const change of [
      { action: 'saved', url: 'https://erp.acme.com/hooks' },
      { action: 'deleted', url: null },
      { action: 'secret-rotated', url: 'https://erp.acme.com/hooks' },
    ]) {
      expect(WebhookChanged.parse(change)).toEqual(change);
    }
    expect(WebhookChanged.safeParse({ action: 'renamed', url: null }).success).toBe(false);
  });

  it('los de documentos y cuestionarios llevan el nombre del archivo (opcional)', () => {
    expect(DocumentReceived.parse({ documentId: DOC, fileName: 'p.pdf' })).toMatchObject({
      fileName: 'p.pdf',
    });
    expect(DocumentDeleted.parse({ documentId: DOC })).toEqual({ documentId: DOC });
    expect(
      DocumentFailed.parse({
        documentId: DOC,
        stage: 'extraction',
        reason: 'x',
        fileName: 'p.pdf',
      }),
    ).toMatchObject({ fileName: 'p.pdf' });
    for (const schema of [QuestionnaireReceived, QuestionnaireOutOfQuota, QuestionnaireApproved]) {
      expect(schema.parse({ questionnaireId: QNR, fileName: 'seg.xlsx' })).toMatchObject({
        fileName: 'seg.xlsx',
      });
    }
    expect(
      QuestionnaireReady.parse({ questionnaireId: QNR, answered: 1, toReview: 0, fileName: 's' }),
    ).toMatchObject({ fileName: 's' });
    expect(
      QuestionnaireFailed.parse({ questionnaireId: QNR, reason: 'x', fileName: 's' }),
    ).toMatchObject({ fileName: 's' });
  });

  it('la lista de eventos auditables: los del plan, todos en el registro', () => {
    expect([...AUDITED_EVENTS].sort()).toEqual(
      [
        'UserInvited',
        'UserJoined',
        'UserRemoved',
        'InviteCancelled',
        'ApiKeyCreated',
        'ApiKeyDeleted',
        'DocumentReceived',
        'DocumentDeleted',
        'DocumentFailed',
        'QuestionnaireReceived',
        'QuestionnaireOutOfQuota',
        'QuestionnaireReady',
        'QuestionnaireFailed',
        'QuestionReviewed',
        'QuestionnaireApproved',
        'QuestionnaireExported',
        'WebhookChanged',
        'PlanChanged',
        'CreditsPurchased',
        'TrialWillEnd',
        'PaymentFailed',
        'QuotaWarning',
      ].sort(),
    );
    for (const type of AUDITED_EVENTS) expect(Events[type]).toBeDefined();
  });
});
