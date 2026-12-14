import { type AuditEntry, AuditPage } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { actorLabel, describeEntry, whoLabel } from './activity';

const entry = (type: AuditEntry['type'], data: Record<string, unknown>): AuditEntry => ({
  id: 'ev-1',
  type,
  occurredAt: '2026-12-13T10:00:00.000Z',
  actor: { id: 'u_1', name: 'Ana', kind: 'person' },
  data,
});
const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const KEY = 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('el historial en palabras', () => {
  it('quién: una persona, una llave, alguien sin nombre, o el sistema (Stripe incluido)', () => {
    expect(actorLabel({ id: 'u_1', name: 'Ana', kind: 'person' })).toBe('Ana');
    expect(actorLabel({ id: `key:${KEY}`, name: 'ERP', kind: 'key' })).toBe('La llave «ERP»');
    expect(actorLabel({ id: 'u_9', name: null, kind: 'person' })).toBe('Alguien');
    expect(actorLabel({ id: 'key:k_9', name: null, kind: 'key' })).toBe('Una llave de API');
  });

  it('sin actor: lo que hace el sistema o Stripe es "El sistema"; lo que hace una persona, "Alguien"', () => {
    expect(whoLabel({ ...entry('QuotaWarning', {}), actor: null })).toBe('El sistema');
    expect(whoLabel({ ...entry('PaymentFailed', {}), actor: null })).toBe('El sistema');
    expect(whoLabel({ ...entry('UserRemoved', {}), actor: null })).toBe('Alguien');
    expect(whoLabel({ ...entry('DocumentDeleted', {}), actor: null })).toBe('Alguien');
  });

  it('un tipo que esta versión no conoce: la página se lee igual y sale "Otro cambio"', () => {
    const page = AuditPage.parse({
      items: [{ ...entry('TipoNuevo', {}), actor: null }],
      nextCursor: null,
    });
    expect(describeEntry(page.items[0]!)).toBe('Otro cambio (TipoNuevo)');
    expect(whoLabel(page.items[0]!)).toBe('Alguien');
  });

  it('los hitos que hace el sistema (listo, sin cupo, falló, el 80 %) los firma el sistema', () => {
    const ready = entry('QuestionnaireReady', { questionnaireId: QNR, answered: 1, toReview: 0 });
    expect(whoLabel(ready)).toBe('El sistema'); // aunque el evento lleve a quien lo subió
    for (const type of [
      'QuestionnaireFailed',
      'QuestionnaireOutOfQuota',
      'DocumentFailed',
    ] as const) {
      expect(whoLabel(entry(type, {}))).toBe('El sistema');
    }
    expect(whoLabel(entry('QuestionnaireApproved', { questionnaireId: QNR }))).toBe('Ana');
    expect(whoLabel({ ...entry('PlanChanged', {}), actor: null })).toBe('El sistema');
  });

  it.each<[AuditEntry['type'], Record<string, unknown>, string]>([
    [
      'UserInvited',
      {
        email: 'eva@acme.com',
        role: 'member',
        expiresAt: '2026-12-20T10:00:00.000Z',
        inviterName: 'Ana',
        companyName: 'Acme',
      },
      'Invitó a eva@acme.com como miembro',
    ],
    [
      'UserJoined',
      { userId: 'u_2', email: 'eva@acme.com', name: 'Eva', role: 'admin' },
      'Entró en el equipo',
    ],
    ['UserRemoved', { userId: 'u_2', email: 'eva@acme.com' }, 'Quitó a eva@acme.com del equipo'],
    ['InviteCancelled', { email: 'eva@acme.com' }, 'Canceló la invitación de eva@acme.com'],
    ['ApiKeyCreated', { keyId: KEY, name: 'ERP' }, 'Creó la llave «ERP»'],
    ['ApiKeyDeleted', { keyId: KEY, name: 'ERP' }, 'Borró la llave «ERP»'],
    [
      'DocumentReceived',
      { documentId: DOC, fileName: 'politica.pdf' },
      'Subió el documento politica.pdf',
    ],
    ['DocumentReceived', { documentId: DOC }, 'Subió un documento'],
    [
      'DocumentDeleted',
      { documentId: DOC, fileName: 'politica.pdf' },
      'Borró el documento politica.pdf',
    ],
    [
      'DocumentFailed',
      { documentId: DOC, stage: 'indexing', reason: 'sin cuota', fileName: 'politica.pdf' },
      'No se pudo indexar el documento politica.pdf: sin cuota',
    ],
    [
      'QuestionnaireReceived',
      { questionnaireId: QNR, fileName: 'seg.xlsx' },
      'Subió el cuestionario seg.xlsx',
    ],
    [
      'QuestionnaireOutOfQuota',
      { questionnaireId: QNR, fileName: 'seg.xlsx' },
      'El cuestionario seg.xlsx se quedó sin cupo',
    ],
    [
      'QuestionnaireReady',
      { questionnaireId: QNR, answered: 9, toReview: 3, fileName: 'seg.xlsx' },
      'El cuestionario seg.xlsx quedó listo: 9 respondidas y 3 por revisar',
    ],
    [
      'QuestionnaireFailed',
      { questionnaireId: QNR, reason: 'no tiene preguntas' },
      'No se pudo leer un cuestionario: no tiene preguntas',
    ],
    [
      'QuestionReviewed',
      { questionnaireId: QNR, questionId: '0007', row: 8, fileName: 'seg.xlsx' },
      'Revisó la fila 8 del cuestionario seg.xlsx',
    ],
    [
      'QuestionReviewed',
      { questionnaireId: QNR, questionId: '0007', row: 8 },
      'Revisó la fila 8 de un cuestionario',
    ],
    ['QuestionnaireExported', { questionnaireId: QNR }, 'Descargó el Excel de un cuestionario'],
    [
      'QuestionnaireApproved',
      { questionnaireId: QNR, fileName: 'seg.xlsx' },
      'Aprobó el cuestionario seg.xlsx',
    ],
    [
      'QuestionnaireExported',
      { questionnaireId: QNR, fileName: 'seg.xlsx' },
      'Descargó el Excel del cuestionario seg.xlsx',
    ],
    [
      'WebhookChanged',
      { action: 'saved', url: 'https://erp.acme.com/h' },
      'Guardó el webhook (https://erp.acme.com/h)',
    ],
    ['WebhookChanged', { action: 'deleted', url: null }, 'Quitó el webhook'],
    [
      'WebhookChanged',
      { action: 'secret-rotated', url: 'https://erp.acme.com/h' },
      'Rotó el secreto del webhook',
    ],
    [
      'PlanChanged',
      {
        plan: 'pro',
        interval: 'month',
        limits: { questionsPerMonth: 500, documents: 50, seats: 5 },
        trialEndsAt: '2026-12-27T10:00:00.000Z',
      },
      'El plan pasó a Pro (mensual), en prueba hasta el 27 dic 2026',
    ],
    [
      'PlanChanged',
      {
        plan: 'free',
        interval: null,
        limits: { questionsPerMonth: 50, documents: 5, seats: 1 },
        trialEndsAt: null,
      },
      'El plan pasó a Free',
    ],
    ['CreditsPurchased', { credits: 200 }, 'Se compraron 200 preguntas'],
    [
      'TrialWillEnd',
      { plan: 'pro', trialEndsAt: '2026-12-27T10:00:00.000Z' },
      'La prueba de Pro termina el 27 dic 2026',
    ],
    [
      'PaymentFailed',
      { plan: 'business', attemptedAt: '2026-12-13T10:00:00.000Z' },
      'No se pudo cobrar el plan Business',
    ],
    ['QuotaWarning', { used: 40, limit: 50 }, 'Se usaron 40 de las 50 preguntas del mes'],
  ])('%s: %s', (type, data, expected) => {
    expect(describeEntry(entry(type, data))).toBe(expected);
  });

  it('unos datos que no cumplen su contrato (otra versión) no rompen la página', () => {
    expect(describeEntry(entry('QuotaWarning', { used: 'muchas' }))).toBe(
      'Otro cambio (QuotaWarning)',
    );
  });

  it('una sola respondida, en singular', () => {
    const ready = entry('QuestionnaireReady', {
      questionnaireId: QNR,
      answered: 1,
      toReview: 0,
      fileName: 'seg.xlsx',
    });
    expect(describeEntry(ready)).toBe(
      'El cuestionario seg.xlsx quedó listo: 1 respondida y 0 por revisar',
    );
  });
});
