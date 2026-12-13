import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { loadConfig } from './config';

const Schema = z.object({ TABLE_NAME: z.string(), COOKIE_SECURE: z.stringbool() });

describe('loadConfig', () => {
  it('devuelve los valores ya convertidos', () => {
    expect(loadConfig(Schema, { TABLE_NAME: 't', COOKIE_SECURE: 'false' })).toEqual({
      TABLE_NAME: 't',
      COOKIE_SECURE: false,
    });
  });

  it('nombra todas las variables que faltan', () => {
    expect(() => loadConfig(Schema, {})).toThrow(
      /Configuración inválida:.*TABLE_NAME.*COOKIE_SECURE/,
    );
  });
});
