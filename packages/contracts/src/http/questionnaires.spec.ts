import { describe, expect, it } from 'vitest';

import { QuestionAnswered, QuestionnaireApproved, QuestionReceived } from '../events';
import {
  CreateQuestionnaireUploadBody,
  ExportTicket,
  MAX_QUESTIONNAIRE_BYTES,
  QuestionId,
  QuestionnaireId,
  ReviewQuestionBody,
} from './questionnaires';

const ULID = '01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los contratos de cuestionarios', () => {
  it('acepta un Excel o un CSV, sin importar mayúsculas', () => {
    expect(
      CreateQuestionnaireUploadBody.parse({ fileName: ' Seguridad 2026.XLSX ', size: 10 }),
    ).toEqual({
      fileName: 'Seguridad 2026.XLSX',
      size: 10,
    });
    expect(
      CreateQuestionnaireUploadBody.safeParse({ fileName: 'preguntas.csv', size: 10 }).success,
    ).toBe(true);
  });

  it('rechaza otra extensión, tamaño 0 y más de 5 MB', () => {
    for (const body of [
      { fileName: 'politica.pdf', size: 10 },
      { fileName: 'a.xlsx', size: 0 },
      { fileName: 'a.xlsx', size: MAX_QUESTIONNAIRE_BYTES + 1 },
    ]) {
      expect(CreateQuestionnaireUploadBody.safeParse(body).success).toBe(false);
    }
  });

  it('los ids: q_ más un ULID para el cuestionario, 4 cifras para la pregunta', () => {
    expect(QuestionnaireId.safeParse(`q_${ULID}`).success).toBe(true);
    expect(QuestionnaireId.safeParse(`d_${ULID}`).success).toBe(false);
    expect(QuestionId.safeParse('0042').success).toBe(true);
    expect(QuestionId.safeParse('42').success).toBe(false);
  });

  it('QuestionAnswered solo admite ANSWERED o TO_REVIEW', () => {
    const base = {
      questionnaireId: `q_${ULID}`,
      questionId: '0001',
      answer: 'Sí, con AES-256.',
      citations: [{ documentId: `d_${ULID}`, documentName: 'politica.pdf', page: 3 }],
      tokens: 120,
    };
    expect(QuestionAnswered.safeParse({ ...base, status: 'ANSWERED' }).success).toBe(true);
    expect(QuestionAnswered.safeParse({ ...base, status: 'PENDING' }).success).toBe(false);
  });

  it('QuestionReceived: la pregunta, de 1 a 2.000 caracteres', () => {
    const base = { questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW', questionId: '0001' };
    expect(QuestionReceived.safeParse({ ...base, text: 'a'.repeat(2000) }).success).toBe(true);
    expect(QuestionReceived.safeParse({ ...base, text: 'a'.repeat(2001) }).success).toBe(false);
  });

  it('ReviewQuestionBody: la respuesta de una persona, de 1 a 4.000 caracteres sin espacios de sobra', () => {
    expect(ReviewQuestionBody.parse({ answer: '  Sí, con AES-256.  ', basedOn: null })).toEqual({
      answer: 'Sí, con AES-256.',
      basedOn: null,
    });
    expect(ReviewQuestionBody.safeParse({ answer: '   ', basedOn: null }).success).toBe(false);
    expect(ReviewQuestionBody.safeParse({ answer: 'a'.repeat(4001), basedOn: null }).success).toBe(
      false,
    );
    // La versión en la que se basa es obligatoria: sin ella no se sabría si alguien la cambió.
    expect(ReviewQuestionBody.safeParse({ answer: 'Sí' }).success).toBe(false);
    expect(
      ReviewQuestionBody.safeParse({ answer: 'Sí', basedOn: '2026-12-13T12:00:00.000Z' }).success,
    ).toBe(true);
  });

  it('ExportTicket: la URL de descarga y hasta cuándo vale', () => {
    expect(
      ExportTicket.safeParse({ url: 'https://s3.test/x', expiresAt: '2026-12-13T12:15:00.000Z' })
        .success,
    ).toBe(true);
    expect(ExportTicket.safeParse({ url: 'no es una url', expiresAt: 'mañana' }).success).toBe(
      false,
    );
  });

  it('QuestionnaireApproved: el cuestionario aprobado', () => {
    expect(QuestionnaireApproved.safeParse({ questionnaireId: `q_${ULID}` }).success).toBe(true);
    expect(QuestionnaireApproved.safeParse({ questionnaireId: 'q_1' }).success).toBe(false);
  });
});
