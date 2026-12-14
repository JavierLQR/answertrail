import type { QuestionnaireDetail, QuestionView } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api';

import { applyReviewed, exportErrorMessage, retryErrorMessage, reviewErrorMessage } from './review';

const question = (
  id: string,
  status: QuestionView['status'],
  answer: string | null = null,
): QuestionView => ({
  id,
  row: 2,
  text: id,
  status,
  answer,
  citations: [],
  reason: status === 'TO_REVIEW' ? 'sin evidencia' : null,
  nextAttemptAt: null,
  reviewedBy: null,
  reviewedAt: null,
});
const detail: QuestionnaireDetail = {
  questionnaire: {
    id: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
    fileName: 'a.xlsx',
    size: 1,
    format: 'xlsx',
    status: 'READY',
    total: 2,
    done: 2,
    toReview: 1,
    failureReason: null,
    createdAt: '2026-12-13T12:00:00.000Z',
    approvedBy: null,
    approvedAt: null,
  },
  questions: [question('0001', 'ANSWERED', 'Sí'), question('0002', 'TO_REVIEW', 'Creo que sí')],
};
const reviewed = (id: string, answer: string): QuestionView => ({
  ...question(id, 'REVIEWED', answer),
  reviewedBy: 'u_ana',
  reviewedAt: '2026-12-13T13:00:00.000Z',
});

describe('applyReviewed (la caché tras corregir o aceptar)', () => {
  it('una por revisar: la pregunta guardada, y toReview baja uno', () => {
    const next = applyReviewed(detail, reviewed('0002', 'Sí, con AES-256.'));

    expect(next.questions[1]).toMatchObject({ status: 'REVIEWED', answer: 'Sí, con AES-256.' });
    expect(next.questionnaire).toMatchObject({ done: 2, toReview: 0 });
  });

  it('una respondida: la pregunta guardada, sin tocar toReview', () => {
    const next = applyReviewed(detail, reviewed('0001', 'Sí, siempre.'));

    expect(next.questions[0]).toMatchObject({ status: 'REVIEWED', answer: 'Sí, siempre.' });
    expect(next.questionnaire).toMatchObject({ toReview: 1 });
  });
});

describe('reviewErrorMessage', () => {
  it('cada error de la API con su texto para la persona', () => {
    expect(reviewErrorMessage(new ApiError(409, 'question-changed'))).toBe(
      'Otra persona la cambió mientras tanto: ya ves su versión; corrige sobre ella si hace falta.',
    );
    expect(reviewErrorMessage(new ApiError(409, 'questions-to-review'))).toBe(
      'Quedan preguntas por revisar.',
    );
    expect(reviewErrorMessage(new ApiError(500, 'internal'))).toBe(
      'No se pudo guardar. Inténtalo de nuevo.',
    );
  });

  it('un cuerpo que no pasa la validación del cliente (vacío o de más de 4.000): su texto', () => {
    const invalid = Object.assign(new Error('zod'), { name: 'ZodError' });
    expect(reviewErrorMessage(invalid)).toBe(
      'La respuesta no puede quedar vacía ni pasar de 4.000 caracteres.',
    );
  });

  it('descargar tiene su propio texto', () => {
    expect(exportErrorMessage(new ApiError(500, 'internal'))).toBe(
      'No se pudo preparar el Excel. Inténtalo de nuevo.',
    );
    expect(exportErrorMessage(new ApiError(422, 'questionnaire-too-wide'))).toBe(
      'El cuestionario no tiene sitio para tres columnas más.',
    );
  });
});

describe('retryErrorMessage (reintentar un cuestionario sin cupo)', () => {
  it('ya no estaba sin cupo (otra pestaña lo reintentó): su texto; si no, el de siempre', () => {
    expect(retryErrorMessage(new ApiError(409, 'questionnaire-not-blocked'))).toBe(
      'Ya no estaba sin cupo: actualiza la página.',
    );
    expect(retryErrorMessage(new ApiError(500, 'internal'))).toBe(
      'No se pudo reintentar. Inténtalo de nuevo.',
    );
  });
});
