// El coste estimado de la IA de una empresa: sus tokens del mes (los suma usage desde cada
// QuestionAnswered) al precio de referencia de Gemini de pago. Es una estimación: el free tier
// no cuesta nada, y un evento repetido puede sumar dos veces.

/** USD por millón de tokens, mezclando entrada y salida (referencia: Gemini Flash de pago). */
export const USD_PER_MILLION_TOKENS = 0.4;

/** En USD, con seis decimales. */
export const estimatedCostUsd = (tokens: number) =>
  Math.round(tokens * USD_PER_MILLION_TOKENS) / 1e6;
