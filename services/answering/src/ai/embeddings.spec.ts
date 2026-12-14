import { describe, expect, it, vi } from 'vitest';

import { PermanentAiError, QuotaExceededError, RateLimitedError } from './errors';
import { createEmbedder, createQueryEmbedder } from './embeddings';

const vector = (size = 768) => Array.from({ length: size }, (_, i) => i / size);
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** El error de Gemini tal como lo manda la API (google.rpc.Status). */
const geminiError = (code: number, status: string, message: string, details: unknown[] = []) =>
  json(code, { error: { code, status, message, details } });
const quotaFailure = (quotaId: string) => ({
  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
  violations: [
    { quotaMetric: 'generativelanguage.googleapis.com/embed_content_requests', quotaId },
  ],
});
const retryInfo = (retryDelay: string) => ({
  '@type': 'type.googleapis.com/google.rpc.RetryInfo',
  retryDelay,
});

/** Un fetch que responde, por orden, con lo que se le da, y apunta las peticiones. */
function fakeFetch(...responses: Response[]) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init! });
    return responses.shift()!;
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}
const noSleep = vi.fn(async () => undefined);

describe('createEmbedder (Gemini por su API REST)', () => {
  it('devuelve un vector de 768 por texto, pidiendo RETRIEVAL_DOCUMENT a 768 dimensiones', async () => {
    const { fetch, requests } = fakeFetch(
      json(200, { embeddings: [{ values: vector() }, { values: vector() }] }),
    );

    const vectors = await createEmbedder('clave', { fetch, sleep: noSleep })(['uno', 'dos']);

    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(768);
    expect(requests[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents',
    );
    expect(new Headers(requests[0]!.init.headers).get('x-goog-api-key')).toBe('clave');
    expect(JSON.parse(String(requests[0]!.init.body)).requests[1]).toEqual({
      model: 'models/gemini-embedding-001',
      content: { parts: [{ text: 'dos' }] },
      taskType: 'RETRIEVAL_DOCUMENT',
      outputDimensionality: 768,
    });
  });

  it('429 de la cuota del día: QuotaExceededError', async () => {
    const { fetch } = fakeFetch(
      geminiError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota', [
        quotaFailure('EmbedContentRequestsPerDayPerProjectPerModel-FreeTier'),
      ]),
    );

    await expect(
      createEmbedder('clave', { fetch, sleep: noSleep })(['uno']),
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it('429 del límite por minuto: espera lo que dice Gemini y lo vuelve a intentar', async () => {
    const sleep = vi.fn(async () => undefined);
    const { fetch } = fakeFetch(
      geminiError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota', [
        quotaFailure('EmbedContentRequestsPerMinutePerProjectPerModel-FreeTier'),
        retryInfo('2s'),
      ]),
      json(200, { embeddings: [{ values: vector() }] }),
    );

    await expect(createEmbedder('clave', { fetch, sleep })(['uno'])).resolves.toHaveLength(1);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('400 de clave no válida: PermanentAiError', async () => {
    const { fetch } = fakeFetch(
      geminiError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.'),
    );

    await expect(createEmbedder('mala', { fetch, sleep: noSleep })(['uno'])).rejects.toBeInstanceOf(
      PermanentAiError,
    );
  });

  it('503: un error normal, que se reintenta (ni cuota ni permanente)', async () => {
    const { fetch } = fakeFetch(geminiError(503, 'UNAVAILABLE', 'The model is overloaded'));

    const error = await createEmbedder('clave', { fetch, sleep: noSleep })(['uno']).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(QuotaExceededError);
    expect(error).not.toBeInstanceOf(PermanentAiError);
  });

  it('un vector de otro tamaño es un error (Pinecone espera 768)', async () => {
    const { fetch } = fakeFetch(json(200, { embeddings: [{ values: vector(3) }] }));

    await expect(createEmbedder('clave', { fetch, sleep: noSleep })(['uno'])).rejects.toThrow(
      '768',
    );
  });

  it('createQueryEmbedder: un vector para la consulta, pidiendo RETRIEVAL_QUERY', async () => {
    const { fetch, requests } = fakeFetch(json(200, { embeddings: [{ values: vector() }] }));

    const query = await createQueryEmbedder('clave', { fetch, sleep: noSleep })('¿Cifráis?');

    expect(query).toHaveLength(768);
    expect(JSON.parse(String(requests[0]!.init.body)).requests[0]).toMatchObject({
      content: { parts: [{ text: '¿Cifráis?' }] },
      taskType: 'RETRIEVAL_QUERY',
    });
  });

  it('el límite por minuto que no se pasa tras sus esperas: RateLimitedError con la espera de Gemini', async () => {
    const limited = () =>
      geminiError(429, 'RESOURCE_EXHAUSTED', 'Too many requests', [
        quotaFailure('EmbedContentRequestsPerMinutePerProjectPerModel-FreeTier'),
        retryInfo('41s'),
      ]);
    const { fetch } = fakeFetch(limited());

    const error = await createEmbedder('clave', { fetch, sleep: noSleep, rateLimitWaits: 0 })([
      'uno',
    ]).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterMs: 41_000 });
  });
});
