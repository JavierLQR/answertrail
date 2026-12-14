import { describe, expect, it } from 'vitest';

import { estimatedCostUsd, USD_PER_MILLION_TOKENS } from './cost';

describe('el coste estimado de la IA', () => {
  it('los tokens del mes al precio de referencia de Gemini de pago', () => {
    expect(USD_PER_MILLION_TOKENS).toBe(0.4);
    expect(estimatedCostUsd(48_000)).toBe(0.0192);
    expect(estimatedCostUsd(0)).toBe(0);
    expect(estimatedCostUsd(2_500_000)).toBe(1);
  });
});
