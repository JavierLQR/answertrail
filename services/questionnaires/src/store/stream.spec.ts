import { describe, expect, it } from 'vitest';

import { toQuestionnaireChange } from './questionnaires-store';

const id = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
// Así llegan los ítems en el stream: con las claves guardadas (PK/SK con prefijo) y el `type`.
const questionItem = {
  PK: `QNR#${id}`,
  SK: 'Q#0001',
  type: 'question',
  companyId: 'acme',
  correlationId: 'c-1',
  uploadedBy: 'u_ana',
  row: 2,
  text: '¿MFA?',
  status: 'PENDING',
};

describe('toQuestionnaireChange', () => {
  it('un ítem Q#: la pregunta, con sus claves sin prefijo', () => {
    expect(toQuestionnaireChange({ eventName: 'INSERT', newImage: questionItem })).toEqual({
      kind: 'question',
      eventName: 'INSERT',
      old: undefined,
      new: {
        questionnaireId: id,
        questionId: '0001',
        companyId: 'acme',
        correlationId: 'c-1',
        uploadedBy: 'u_ana',
        row: 2,
        text: '¿MFA?',
        status: 'PENDING',
      },
    });
  });

  it('la cabecera borrada por el TTL: la cabecera, solo con su imagen de antes', () => {
    const change = toQuestionnaireChange({
      eventName: 'REMOVE',
      oldImage: {
        PK: 'COMPANY#acme',
        SK: `QNR#${id}`,
        type: 'questionnaire',
        fileName: 'a.xlsx',
        size: 1,
        format: 'xlsx',
        status: 'PENDING',
        total: 0,
        done: 0,
        toReview: 0,
        uploadedBy: 'u_ana',
        correlationId: 'c-1',
        createdAt: '2026-12-13T12:00:00.000Z',
        expiresAt: 2_000_000_000,
      },
    });
    expect(change).toMatchObject({
      kind: 'questionnaire',
      old: { companyId: 'acme', questionnaireId: id },
    });
  });

  it('un ítem de otra cosa: nada', () => {
    expect(
      toQuestionnaireChange({ eventName: 'INSERT', newImage: { PK: 'X', SK: 'Y' } }),
    ).toBeUndefined();
  });
});
