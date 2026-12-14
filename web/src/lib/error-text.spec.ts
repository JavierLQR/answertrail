import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ApiError } from './api';
import { errorText } from './error-text';

const texts = { 'email-taken': 'Ese email ya está.', 'invalid-body': 'Escribe un email válido.' };

describe('errorText', () => {
  it('un error de la API con su texto; sin texto para su código, el de reserva', () => {
    expect(errorText(new ApiError(409, 'email-taken'), texts, 'No se pudo.')).toBe(
      'Ese email ya está.',
    );
    expect(errorText(new ApiError(500, 'boom'), texts, 'No se pudo.')).toBe('No se pudo.');
  });

  it('lo que no pasa la validación del navegador: el texto de invalid-body', () => {
    const invalid = z.email().safeParse('bob').error as Error;
    expect(errorText(invalid, texts, 'No se pudo.')).toBe('Escribe un email válido.');
  });

  it('un fallo de red (en inglés, del navegador) nunca llega a la persona: el de reserva', () => {
    expect(errorText(new TypeError('Failed to fetch'), texts, 'No se pudo.')).toBe('No se pudo.');
  });
});
