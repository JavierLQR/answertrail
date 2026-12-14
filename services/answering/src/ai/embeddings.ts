// Los embeddings de Gemini por su API REST. No usamos la clase de LangChain: se traga los errores
// (devuelve vectores vacíos) y no distingue la cuota del día del límite por minuto.
import { parseJson } from '@answertrail/contracts';
import { z } from 'zod';

import { PermanentIndexingError, QuotaExceededError } from '../indexing/types';

const MODEL = 'gemini-embedding-001';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`;
/** El tamaño del índice de Pinecone. */
const DIMENSIONS = 768;

const EmbedResponse = z.object({ embeddings: z.array(z.object({ values: z.array(z.number()) })) });

// El error de la API (google.rpc.Status): en `details` dice qué cuota se acabó y cuánto esperar.
const GeminiError = z.object({
  error: z.object({
    message: z.string().default(''),
    details: z.array(z.looseObject({ '@type': z.string() })).default([]),
  }),
});
type Detail = z.infer<typeof GeminiError>['error']['details'][number];

const isDailyQuota = (details: Detail[]) =>
  details.some(
    (detail) =>
      detail['@type'].endsWith('QuotaFailure') &&
      JSON.stringify(detail.violations ?? []).includes('PerDay'),
  );

const retryDelayMs = (details: Detail[]) => {
  const info = details.find((detail) => detail['@type'].endsWith('RetryInfo'));
  const seconds = Number.parseFloat(String(info?.retryDelay ?? ''));
  return Number.isFinite(seconds) ? seconds * 1000 : 10_000;
};

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 120)}…` : text);

type Options = {
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Cuánto se espera a Gemini en cada petición. */
  timeoutMs?: number;
  /** Cuántas veces se espera al límite por minuto antes de rendirse (y que reintente la cola). */
  rateLimitWaits?: number;
};

export function createEmbedder(apiKey: string, options: Options = {}) {
  const fetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const rateLimitWaits = options.rateLimitWaits ?? 3;

  return async (texts: string[]): Promise<number[][]> => {
    const body = JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${MODEL}`,
        content: { parts: [{ text }] },
        taskType: 'RETRIEVAL_DOCUMENT',
        outputDimensionality: DIMENSIONS,
      })),
    });
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      if (response.ok) {
        const { embeddings } = parseJson(EmbedResponse, text);
        if (embeddings.some(({ values }) => values.length !== DIMENSIONS)) {
          throw new Error(`Gemini devolvió vectores que no son de ${DIMENSIONS}`);
        }
        return embeddings.map(({ values }) => values);
      }

      const { message, details } = GeminiError.safeParse(safeJson(text)).data?.error ?? {
        message: text,
        details: [],
      };
      if (response.status === 429) {
        if (isDailyQuota(details)) throw new QuotaExceededError(message);
        // El límite por minuto: se pasa en segundos, aquí mismo.
        if (attempt < rateLimitWaits) {
          await sleep(retryDelayMs(details));
          continue;
        }
      }
      if ([400, 401, 403].includes(response.status)) {
        throw new PermanentIndexingError(`Gemini rechazó la petición: ${short(message)}`);
      }
      throw new Error(`Gemini respondió ${response.status}: ${short(message)}`);
    }
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
