import { describe, expect, it } from 'vitest';

import { attachmentDisposition } from './s3';

describe('attachmentDisposition (el nombre con el que se descarga)', () => {
  it('ASCII de reserva sin acentos ni comillas, y el nombre de verdad en UTF-8 (RFC 8187)', () => {
    expect(attachmentDisposition(`Ñandú o'brien (v2)*"x".xlsx`)).toBe(
      `attachment; filename="Nandu o'brien (v2)*_x_.xlsx"; filename*=UTF-8''%C3%91and%C3%BA%20o%27brien%20%28v2%29%2A%22x%22.xlsx`,
    );
  });

  it('un salto de línea en el nombre no sale de la cabecera', () => {
    expect(attachmentDisposition('a\r\nb.xlsx')).not.toMatch(/[\r\n]/);
  });
});
