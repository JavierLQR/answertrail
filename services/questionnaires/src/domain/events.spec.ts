import { describe, expect, it } from 'vitest';

import { questionnaireEvents } from './events';
import type { QuestionnaireRecord, QuestionRecord } from './types';

const id = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const header = (overrides: Partial<QuestionnaireRecord> = {}): QuestionnaireRecord => ({
  companyId: 'acme',
  questionnaireId: id,
  fileName: 'seguridad.xlsx',
  size: 1234,
  format: 'xlsx',
  status: 'PARSING',
  total: 0,
  done: 0,
  toReview: 0,
  uploadedBy: 'u_ana',
  correlationId: 'c-1',
  createdAt: '2026-12-13T12:00:00.000Z',
  ...overrides,
});
const question = (overrides: Partial<QuestionRecord> = {}): QuestionRecord => ({
  questionnaireId: id,
  questionId: '0007',
  companyId: 'acme',
  correlationId: 'c-1',
  uploadedBy: 'u_ana',
  row: 8,
  text: '¿Cifráis los datos en reposo?',
  status: 'PENDING',
  ...overrides,
});
const envelope = { companyId: 'acme', actorId: 'u_ana', correlationId: 'c-1' };

describe('questionnaireEvents', () => {
  it('una pregunta nueva: QuestionReceived con su texto', () => {
    expect(questionnaireEvents({ kind: 'question', eventName: 'INSERT', new: question() })).toEqual(
      [
        {
          ...envelope,
          type: 'QuestionReceived',
          data: { questionnaireId: id, questionId: '0007', text: '¿Cifráis los datos en reposo?' },
        },
      ],
    );
  });

  it('una pregunta retenida (HELD) no sale; sale a responderse al pasar a PENDING (hay cupo)', () => {
    expect(
      questionnaireEvents({
        kind: 'question',
        eventName: 'INSERT',
        new: question({ status: 'HELD' }),
      }),
    ).toEqual([]);
    expect(
      questionnaireEvents({
        kind: 'question',
        eventName: 'MODIFY',
        old: question({ status: 'HELD' }),
        new: question(),
      }).map((event) => event.type),
    ).toEqual(['QuestionReceived']);
  });

  it('a SUBMITTED (leído, o reintentado tras quedarse sin cupo): QuestionnaireSubmitted', () => {
    for (const from of ['PARSING', 'NO_QUOTA'] as const) {
      expect(
        questionnaireEvents({
          kind: 'questionnaire',
          eventName: 'MODIFY',
          old: header({ status: from, total: 12 }),
          new: header({ status: 'SUBMITTED', total: 12 }),
        }),
        from,
      ).toEqual([
        {
          ...envelope,
          type: 'QuestionnaireSubmitted',
          data: { questionnaireId: id, questions: 12 },
        },
      ]);
    }
  });

  it('de SUBMITTED a NO_QUOTA: QuestionnaireOutOfQuota (la web enseña "sin cupo")', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header({ status: 'SUBMITTED', total: 12 }),
        new: header({ status: 'NO_QUOTA', total: 12 }),
      }),
    ).toEqual([
      {
        ...envelope,
        type: 'QuestionnaireOutOfQuota',
        data: { questionnaireId: id, fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('fase 4: una pregunta revisada (un reviewedAt nuevo) → QuestionReviewed, con quien la revisó', () => {
    const answered = question({ status: 'TO_REVIEW', fileName: 'seguridad.xlsx' });
    const reviewed = {
      ...answered,
      status: 'REVIEWED' as const,
      answer: 'Sí',
      reviewedBy: 'u_beto',
      reviewedAt: '2026-12-13T13:00:00.000Z',
    };
    const expected = [
      {
        ...envelope,
        actorId: 'u_beto',
        type: 'QuestionReviewed',
        data: { questionnaireId: id, questionId: '0007', row: 8, fileName: 'seguridad.xlsx' },
      },
    ];
    expect(
      questionnaireEvents({ kind: 'question', eventName: 'MODIFY', old: answered, new: reviewed }),
    ).toEqual(expected);
    // Corregirla otra vez es otra revisión; la misma escritura repetida, no.
    const again = { ...reviewed, reviewedAt: '2026-12-13T14:00:00.000Z' };
    expect(
      questionnaireEvents({ kind: 'question', eventName: 'MODIFY', old: reviewed, new: again }),
    ).toHaveLength(1);
    expect(
      questionnaireEvents({ kind: 'question', eventName: 'MODIFY', old: reviewed, new: reviewed }),
    ).toEqual([]);
  });

  it('fase 4: descargar el Excel (un lastExportedAt nuevo) → QuestionnaireExported, sin cambiar de estado', () => {
    const ready = header({ status: 'READY', total: 2, done: 2 });
    const exported = {
      ...ready,
      lastExportedAt: '2026-12-13T15:00:00.000Z',
      lastExportedBy: 'key:k_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
    };
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: ready,
        new: exported,
      }),
    ).toEqual([
      {
        ...envelope,
        actorId: 'key:k_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
        type: 'QuestionnaireExported',
        data: { questionnaireId: id, fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('una pregunta que cambia (su respuesta): nada', () => {
    expect(
      questionnaireEvents({
        kind: 'question',
        eventName: 'MODIFY',
        old: question(),
        new: question({ status: 'ANSWERED', answer: 'Sí' }),
      }),
    ).toEqual([]);
  });

  it('de PENDING a PARSING (llegó el archivo): QuestionnaireReceived', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header({ status: 'PENDING' }),
        new: header(),
      }),
    ).toEqual([
      {
        ...envelope,
        type: 'QuestionnaireReceived',
        data: { questionnaireId: id, fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('de PARSING a ANSWERING: QuestionnaireParsed con el total', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header(),
        new: header({ status: 'ANSWERING', total: 12 }),
      }),
    ).toEqual([
      { ...envelope, type: 'QuestionnaireParsed', data: { questionnaireId: id, total: 12 } },
    ]);
  });

  it('a READY: QuestionnaireReady con respondidas (done - toReview) y por revisar', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header({ status: 'ANSWERING', total: 12, done: 12, toReview: 3 }),
        new: header({ status: 'READY', total: 12, done: 12, toReview: 3 }),
      }),
    ).toEqual([
      {
        ...envelope,
        type: 'QuestionnaireReady',
        data: { questionnaireId: id, answered: 9, toReview: 3, fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('de READY a APPROVED: QuestionnaireApproved, con quien lo aprobó como actor', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header({ status: 'READY', total: 2, done: 2 }),
        new: header({ status: 'APPROVED', total: 2, done: 2, approvedBy: 'u_beto' }),
      }),
    ).toEqual([
      {
        ...envelope,
        actorId: 'u_beto',
        type: 'QuestionnaireApproved',
        data: { questionnaireId: id, fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('a FAILED: QuestionnaireFailed con el motivo', () => {
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: header(),
        new: header({ status: 'FAILED', failureReason: 'no tiene preguntas' }),
      }),
    ).toEqual([
      {
        ...envelope,
        type: 'QuestionnaireFailed',
        data: { questionnaireId: id, reason: 'no tiene preguntas', fileName: 'seguridad.xlsx' },
      },
    ]);
  });

  it('la cabecera sin cambio de estado (el contador), creada o borrada por el TTL: nada', () => {
    const answering = header({ status: 'ANSWERING', total: 12, done: 4 });
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'MODIFY',
        old: answering,
        new: { ...answering, done: 5 },
      }),
    ).toEqual([]);
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'INSERT',
        new: header({ status: 'PENDING' }),
      }),
    ).toEqual([]);
    expect(
      questionnaireEvents({
        kind: 'questionnaire',
        eventName: 'REMOVE',
        old: header({ status: 'PENDING' }),
      }),
    ).toEqual([]);
  });
});
