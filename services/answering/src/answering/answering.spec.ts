import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { PermanentAiError, QuotaExceededError, RateLimitedError } from '../ai/errors';
import { answerQuestion } from './answer-question';
import { fakeAnswerer } from './fake-deps';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const QUESTION = '¿Cifráis los datos en reposo?';
const received: ReceivedEvent<'QuestionReceived'> = {
  eventId: 'ev-1',
  occurredAt: '2026-12-13T12:00:00.000Z',
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  version: 1,
  type: 'QuestionReceived',
  data: { questionnaireId: QNR, questionId: '0007', text: QUESTION },
};
const politica = {
  documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VA',
  documentName: 'politica.pdf',
  page: 3,
};
const iso = { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VB', documentName: 'iso.pdf', page: 7 };
const acmeChunks = {
  acme: [
    { ...politica, text: 'Los datos se cifran con AES-256.' },
    { ...iso, text: 'Control A.8.24: uso de criptografía.' },
  ],
};
const envelope = { companyId: 'acme', actorId: 'u_ana', correlationId: 'c-1' };
const toReview = (reason: string, tokens: number) => ({
  ...envelope,
  type: 'QuestionAnswered',
  data: {
    questionnaireId: QNR,
    questionId: '0007',
    status: 'TO_REVIEW',
    answer: '',
    citations: [],
    reason,
    tokens,
  },
});

describe('answerQuestion', () => {
  it('basta a la primera: ANSWERED con las citas de los trozos usados (sin repetir) y los tokens', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks, enough: [true], usedChunks: [2, 1, 2] });

    await answerQuestion(received, fake.delivery(), fake.deps);

    expect(fake.calls.search).toEqual([{ namespace: 'acme', query: QUESTION, k: 5 }]);
    expect(fake.published).toEqual([
      {
        ...envelope,
        type: 'QuestionAnswered',
        data: {
          questionnaireId: QNR,
          questionId: '0007',
          status: 'ANSWERED',
          answer: 'Sí, con AES-256.',
          citations: [iso, politica],
          tokens: 400,
        },
      },
    ]);
  });

  it('nunca basta: reformula 2 veces (3 búsquedas) y queda TO_REVIEW con el motivo', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });

    await answerQuestion(received, fake.delivery(), fake.deps);

    expect(fake.calls.search.map((call) => call.query)).toEqual([
      QUESTION,
      `${QUESTION} (otra forma 1)`,
      `${QUESTION} (otra forma 2)`,
    ]);
    expect(fake.calls.reformulate).toEqual([[QUESTION], [QUESTION, `${QUESTION} (otra forma 1)`]]);
    expect(fake.published).toEqual([
      toReview('no encontré evidencia suficiente en tus documentos', 3 * 100 + 2 * 50),
    ]);
  });

  it('sin documentos en el namespace de su empresa: TO_REVIEW sin gastar llamadas a Gemini', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });

    await answerQuestion({ ...received, companyId: 'beta' }, fake.delivery(), fake.deps);

    expect(fake.calls.search).toEqual([{ namespace: 'beta', query: QUESTION, k: 5 }]);
    expect(fake.calls.evaluate).toBe(0);
    expect(fake.published).toMatchObject([
      {
        companyId: 'beta',
        data: {
          status: 'TO_REVIEW',
          reason: 'todavía no hay documentos listos para responder',
          tokens: 0,
        },
      },
    ]);
  });

  it('la respuesta no se apoya en ningún trozo válido: TO_REVIEW con el borrador', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks, enough: [true], usedChunks: [9] });

    await answerQuestion(received, fake.delivery(), fake.deps);

    expect(fake.published).toMatchObject([
      {
        data: {
          status: 'TO_REVIEW',
          answer: 'Sí, con AES-256.',
          citations: [],
          reason: 'la respuesta no cita ningún documento',
        },
      },
    ]);
  });

  it('cuota del día: QuestionDelayed con la hora del próximo intento, espera una hora y relanza', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });
    fake.deps.evaluate = async () => {
      throw new QuotaExceededError();
    };

    await expect(answerQuestion(received, fake.delivery(4), fake.deps)).rejects.toBeInstanceOf(
      QuotaExceededError,
    );

    expect(fake.retries).toEqual([3600]);
    expect(fake.published).toEqual([
      {
        ...envelope,
        type: 'QuestionDelayed',
        data: {
          questionnaireId: QNR,
          questionId: '0007',
          reason: 'se acabó la cuota diaria de la IA',
          nextAttemptAt: '2026-12-13T13:00:00.000Z',
        },
      },
    ]);
  });

  it('en el último intento posible (el 30) ya no se intenta: TO_REVIEW, para no dejarla colgada', async () => {
    // Si los intentos anteriores murieron por el timeout (sin llegar al catch), este es el que cierra.
    const fake = fakeAnswerer({ chunks: acmeChunks, enough: [true] });

    await answerQuestion(received, fake.delivery(30), fake.deps);

    expect(fake.calls.search).toEqual([]);
    expect(fake.published).toEqual([toReview('se agotaron los intentos de responderla', 0)]);
  });

  it('el límite por minuto: espera lo que pide Gemini y repite esa llamada, sin empezar de cero', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks, enough: [true] });
    const evaluate = fake.deps.evaluate;
    let limited = false;
    fake.deps.evaluate = async (question, chunks) => {
      if (!limited) {
        limited = true;
        throw new RateLimitedError('demasiadas peticiones por minuto', 5000);
      }
      return evaluate(question, chunks);
    };

    await answerQuestion(received, fake.delivery(), fake.deps);

    expect(fake.slept).toEqual([5000]);
    expect(fake.calls.search).toHaveLength(1);
    expect(fake.published).toMatchObject([{ data: { status: 'ANSWERED' } }]);
  });

  it('el límite por minuto sin tiempo para esperar: vuelve en un minuto, sin contar como error', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });
    fake.deps.evaluate = async () => {
      throw new RateLimitedError('demasiadas peticiones por minuto', 10_000);
    };

    await expect(
      answerQuestion(received, fake.delivery(3, { remainingMs: 40_000 }), fake.deps),
    ).rejects.toBeInstanceOf(RateLimitedError);

    expect(fake.slept).toEqual([]);
    expect(fake.retries).toEqual([60]);
    expect(fake.requeued).toEqual([]);
    expect(fake.published).toEqual([]);
  });

  it('un error pasajero se reencola con espera; al tercero, TO_REVIEW con el motivo', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });
    fake.deps.search = async () => {
      throw new Error('Pinecone respondió 503\ncon detalles');
    };

    await answerQuestion(received, fake.delivery(1), fake.deps);
    await answerQuestion(received, fake.delivery(2, { errorCount: 1 }), fake.deps);
    expect(fake.requeued).toEqual([30, 60]);
    expect(fake.published).toEqual([]);

    await answerQuestion(received, fake.delivery(3, { errorCount: 2 }), fake.deps);
    expect(fake.published).toEqual([toReview('no se pudo responder: Pinecone respondió 503', 0)]);
  });

  it('un error permanente (la IA sin configurar): TO_REVIEW al momento, con su motivo', async () => {
    const fake = fakeAnswerer({ chunks: acmeChunks });
    fake.deps.search = async () => {
      throw new PermanentAiError('la IA no está configurada');
    };

    await answerQuestion(received, fake.delivery(), fake.deps);

    expect(fake.requeued).toEqual([]);
    expect(fake.published).toEqual([toReview('la IA no está configurada', 0)]);
  });

  it('sin tiempo para otra llamada: no la empieza, y vuelve en un minuto sin contar como error', async () => {
    // Quedarse sin tiempo no es culpa de la pregunta (suele ser por las esperas del límite por minuto).
    const fake = fakeAnswerer({ chunks: acmeChunks });

    await expect(
      answerQuestion(received, fake.delivery(1, { remainingMs: 10_000 }), fake.deps),
    ).rejects.toThrow('se acabó el tiempo de la Lambda');

    expect(fake.calls.search).toEqual([]);
    expect(fake.retries).toEqual([60]);
    expect(fake.requeued).toEqual([]);
    expect(fake.published).toEqual([]);
  });
});
