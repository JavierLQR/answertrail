import { BadRequestException, type PipeTransform } from '@nestjs/common';
import { z, type ZodType } from 'zod';

/**
 * Valida un body, una query o un parámetro con un esquema de zod (normalmente de
 * @answertrail/contracts). Uso: `@Body(new ZodPipe(GoogleLoginBody)) body: GoogleLoginBody`.
 */
export class ZodPipe implements PipeTransform {
  /** `code` va en la respuesta: 'invalid-body' para un body, otro para una query o un parámetro. */
  constructor(
    private readonly schema: ZodType,
    private readonly code = 'invalid-body',
  ) {}

  transform(value: unknown): unknown {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: this.code,
        message: 'Datos no válidos',
        errors: z.flattenError(result.error),
      });
    }
    return result.data;
  }
}
