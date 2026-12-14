import { describe, expect, it, vi } from 'vitest';

import { createChat } from './chat';
import { PermanentAiError, QuotaExceededError } from './errors';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** Lo que devuelve generateContent: el JSON de la respuesta como texto, y los tokens gastados. */
const generated = (value: unknown, totalTokenCount = 120) =>
  json(200, {
    candidates: [
      {
        content: { role: 'model', parts: [{ text: JSON.stringify(value) }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount },
  });

function fakeFetch(...responses: Response[]) {
  /** Lo que se mandó a Gemini, con lo que los tests miran. */
  type Sent = {
    systemInstruction: { parts: { text: string }[] };
    contents: { parts: { text: string }[] }[];
    generationConfig: Record<string, unknown>;
  };
  const requests: { url: string; body: Sent }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init!.body)) });
    return responses.shift()!;
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

const chunks = [
  {
    documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VA',
    documentName: 'politica.pdf',
    page: 3,
    text: 'AES-256.',
  },
];

describe('createChat (Gemini por su API REST)', () => {
  it('evaluate: el prompt con los documentos, temperatura 0 y salida JSON con su esquema', async () => {
    const { fetch, requests } = fakeFetch(generated({ suficiente: true }, 150));

    const result = await createChat('clave', 'gemini-test', { fetch }).evaluate(
      '¿Cifráis?',
      chunks,
    );

    expect(result).toEqual({ enough: true, tokens: 150 });
    expect(requests[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
    );
    const { systemInstruction, contents, generationConfig } = requests[0]!.body;
    // Las reglas van aparte; la pregunta y los documentos, en sus bloques.
    expect(systemInstruction.parts[0]!.text).toMatch(/es dato/);
    expect(contents[0]!.parts[0]!.text).toContain('<documentos>');
    expect(generationConfig).toMatchObject({
      temperature: 0,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', required: ['suficiente'] },
    });
  });

  it('answer: la respuesta y los números de los trozos usados', async () => {
    const { fetch } = fakeFetch(generated({ respuesta: 'Sí, con AES-256.', trozosUsados: [1] }));

    await expect(
      createChat('clave', 'gemini-test', { fetch }).answer('¿Cifráis?', chunks),
    ).resolves.toEqual({ answer: 'Sí, con AES-256.', usedChunks: [1], tokens: 120 });
  });

  it('reformulate: la consulta nueva, sin espacios de sobra', async () => {
    const { fetch } = fakeFetch(generated({ consulta: '  cifrado en reposo AES  ' }));

    await expect(
      createChat('clave', 'gemini-test', { fetch }).reformulate('¿Cifráis?', ['¿Cifráis?']),
    ).resolves.toEqual({ query: 'cifrado en reposo AES', tokens: 120 });
  });

  it('una respuesta bloqueada (sin texto): PermanentAiError con el motivo, no se reintenta', async () => {
    const { fetch } = fakeFetch(json(200, { candidates: [{ finishReason: 'SAFETY' }] }));

    await expect(
      createChat('clave', 'gemini-test', { fetch }).evaluate('¿Cifráis?', chunks),
    ).rejects.toThrow(new PermanentAiError('Gemini no respondió (SAFETY)'));
  });

  it('429 de la cuota del día: QuotaExceededError, como en los embeddings', async () => {
    const { fetch } = fakeFetch(
      json(429, {
        error: {
          code: 429,
          message: 'You exceeded your current quota',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
            },
          ],
        },
      }),
    );

    await expect(
      createChat('clave', 'gemini-test', { fetch }).evaluate('¿Cifráis?', chunks),
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it('una respuesta cortada sin texto (MAX_TOKENS, sin partes): PermanentAiError con el motivo', async () => {
    const { fetch } = fakeFetch(
      json(200, { candidates: [{ content: { role: 'model' }, finishReason: 'MAX_TOKENS' }] }),
    );

    await expect(
      createChat('clave', 'gemini-test', { fetch }).evaluate('¿Cifráis?', chunks),
    ).rejects.toThrow(new PermanentAiError('Gemini no respondió (MAX_TOKENS)'));
  });

  it('404 (un modelo que no existe): PermanentAiError, no se reintenta', async () => {
    const { fetch } = fakeFetch(
      json(404, { error: { code: 404, message: 'models/gemini-test is not found' } }),
    );

    await expect(
      createChat('clave', 'gemini-test', { fetch }).evaluate('¿Cifráis?', chunks),
    ).rejects.toBeInstanceOf(PermanentAiError);
  });
});
