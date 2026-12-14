import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseJson } from './json';

const Pages = z.object({ pages: z.array(z.string()) });

describe('parseJson', () => {
  it('devuelve el valor validado', () => {
    expect(parseJson(Pages, '{"pages":["a",""]}')).toEqual({ pages: ['a', ''] });
  });

  it('un texto que no es JSON falla con un mensaje claro', () => {
    expect(() => parseJson(Pages, '{roto')).toThrow('No es JSON válido');
  });

  it('un JSON que no cumple el esquema nombra el campo', () => {
    expect(() => parseJson(Pages, '{"pages":"a"}')).toThrow(/pages/);
  });
});
