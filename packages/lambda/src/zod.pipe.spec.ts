import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ZodPipe } from './zod.pipe';

// Un esquema cualquiera: el pipe no sabe nada de auth.
const Body = z.object({ idToken: z.string().min(1) });

describe('ZodPipe', () => {
  it('devuelve el valor validado y sin campos de más', () => {
    expect(new ZodPipe(Body).transform({ idToken: 'x', extra: 1 })).toEqual({ idToken: 'x' });
  });

  it('rechaza con 400 y code invalid-body', () => {
    const run = () => new ZodPipe(Body).transform({});
    expect(run).toThrow(BadRequestException);
    try {
      run();
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'invalid-body' });
    }
  });

  it('usa el code que se le da (una query o un parámetro no son el body)', () => {
    try {
      new ZodPipe(z.string(), 'invalid-id').transform(1);
      expect.unreachable('debía rechazar');
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'invalid-id' });
    }
  });
});
