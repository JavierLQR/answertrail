// Gemini por su API REST, con una sola política de errores para todas las llamadas (embeddings y
// chat): la cuota del día → QuotaExceededError (hay que esperar); el límite por minuto → se espera
// aquí mismo, unas pocas veces; 400/401/403/404 → PermanentAiError; lo demás, un error normal (reintenta
// la cola). No usamos las clases de LangChain: la de embeddings se traga los errores.
import { parseJson } from '@answertrail/contracts';
import { z } from 'zod';

import { PermanentAiError, QuotaExceededError, RateLimitedError } from './errors';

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

export type GeminiOptions = {
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Cuánto se espera a Gemini en cada petición. */
  timeoutMs?: number;
  /** Cuántas veces se espera al límite por minuto antes de rendirse con RateLimitedError. */
  rateLimitWaits?: number;
};

/** Llama a `models/<model>:<method>` con este cuerpo y valida la respuesta con `schema`. */
export function createGemini(apiKey: string, options: GeminiOptions = {}) {
  const fetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const rateLimitWaits = options.rateLimitWaits ?? 3;

  return async <T>(model: string, method: string, body: unknown, schema: z.ZodType<T>) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`;
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      if (response.ok) return parseJson(schema, text);

      const { message, details } = GeminiError.safeParse(safeJson(text)).data?.error ?? {
        message: text,
        details: [],
      };
      if (response.status === 429) {
        if (isDailyQuota(details)) throw new QuotaExceededError(message);
        // El límite por minuto: se pasa en segundos, aquí mismo (o fuera, si rateLimitWaits es 0).
        if (attempt < rateLimitWaits) {
          await sleep(retryDelayMs(details));
          continue;
        }
        throw new RateLimitedError(`Gemini: ${short(message)}`, retryDelayMs(details));
      }
      // 404: el modelo no existe (una variable mal puesta); reintentar no lo arregla.
      if ([400, 401, 403, 404].includes(response.status)) {
        throw new PermanentAiError(`Gemini rechazó la petición: ${short(message)}`);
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
