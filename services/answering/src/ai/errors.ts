// Los errores de la IA que deciden qué se hace con un mensaje: esperar la cuota o fallar sin reintentar.
// Los usan el indexer y el answerer.

/** Gemini respondió 429 por la cuota diaria gratis: no es un fallo, hay que esperar. */
export class QuotaExceededError extends Error {
  constructor(cause?: unknown) {
    super('Se acabó la cuota diaria de Gemini', { cause });
    this.name = 'QuotaExceededError';
  }
}

/** El límite por minuto de Gemini, que no se pasó esperando: hay que volver dentro de `retryAfterMs`. */
export class RateLimitedError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message);
    this.name = 'RateLimitedError';
  }
}

/** A la Lambda le queda poco tiempo: mejor reencolar que dejar que la maten a mitad. */
export class OutOfTimeError extends Error {
  constructor() {
    super('se acabó el tiempo de la Lambda');
    this.name = 'OutOfTimeError';
  }
}

/** Un fallo que no se arregla reintentando (falta configuración, por ejemplo). */
export class PermanentAiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentAiError';
  }
}

/** El primer renglón del error, corto: es lo que verá la persona en "Falló" o en "Por revisar". */
export function shortReason(error: unknown): string {
  const line = (error instanceof Error ? error.message : String(error)).split('\n')[0]!.trim();
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}
