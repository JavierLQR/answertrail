import { describe, expect, it } from 'vitest';

import { QuestionnaireStatus, QuestionStatus } from '../http/questionnaires';
import { Events } from './index';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los eventos de la fase 3', () => {
  it('la saga: QuestionnaireSubmitted → QuotaReserved o QuotaRejected, y el aviso del 80 %', () => {
    expect(Events.QuestionnaireSubmitted.parse({ questionnaireId: QNR, questions: 30 })).toEqual({
      questionnaireId: QNR,
      questions: 30,
    });
    expect(Events.QuotaReserved.safeParse({ questionnaireId: QNR, questions: 30 }).success).toBe(
      true,
    );
    expect(
      Events.QuotaRejected.safeParse({ questionnaireId: QNR, questions: 30, available: 12 })
        .success,
    ).toBe(true);
    expect(Events.QuotaWarning.safeParse({ used: 400, limit: 500 }).success).toBe(true);
    expect(
      Events.QuestionnaireSubmitted.safeParse({ questionnaireId: QNR, questions: 0 }).success,
    ).toBe(false);
  });

  it('los de billing: el plan con sus límites, los créditos, la prueba y el pago fallido', () => {
    const changed = {
      plan: 'pro',
      interval: 'month',
      limits: { questionsPerMonth: 500, documents: 50, seats: 5 },
      trialEndsAt: '2026-12-27T10:00:00.000Z',
    };
    expect(Events.PlanChanged.parse(changed)).toEqual(changed);
    expect(Events.PlanChanged.safeParse({ ...changed, plan: 'gold' }).success).toBe(false);
    expect(Events.CreditsPurchased.safeParse({ credits: 200 }).success).toBe(true);
    expect(
      Events.TrialWillEnd.safeParse({ plan: 'pro', trialEndsAt: '2026-12-27T10:00:00.000Z' })
        .success,
    ).toBe(true);
    expect(
      Events.PaymentFailed.safeParse({ plan: 'pro', attemptedAt: '2026-12-13T10:00:00.000Z' })
        .success,
    ).toBe(true);
  });

  it('QuestionnaireOutOfQuota: el cuestionario se quedó sin cupo (lo publica questionnaires)', () => {
    expect(Events.QuestionnaireOutOfQuota.parse({ questionnaireId: QNR })).toEqual({
      questionnaireId: QNR,
    });
  });

  it('los estados nuevos: esperando cupo y sin cupo; la pregunta retenida', () => {
    expect(QuestionnaireStatus.options).toEqual(expect.arrayContaining(['SUBMITTED', 'NO_QUOTA']));
    expect(QuestionStatus.options).toContain('HELD');
  });
});
