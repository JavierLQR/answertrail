import { describe, expect, it } from 'vitest';

import { checkFile } from './check-file';

describe('checkFile (cuestionarios)', () => {
  it('acepta Excel (.xlsx) y CSV, sin mirar mayúsculas', () => {
    expect(checkFile({ name: 'seguridad.xlsx', size: 1000 })).toBeNull();
    expect(checkFile({ name: 'CLIENTE.CSV', size: 1000 })).toBeNull();
  });

  it('rechaza otros formatos (también el .xls antiguo), vacíos, de más de 5 MB o con nombres largos', () => {
    expect(checkFile({ name: 'politica.pdf', size: 10 })).toBe(
      'Solo se aceptan Excel (.xlsx) o CSV',
    );
    expect(checkFile({ name: 'viejo.xls', size: 10 })).toBe('Solo se aceptan Excel (.xlsx) o CSV');
    expect(checkFile({ name: 'a.xlsx', size: 0 })).toBe('El archivo está vacío');
    expect(checkFile({ name: 'a.xlsx', size: 5 * 1024 * 1024 + 1 })).toBe(
      'El archivo pasa de 5 MB',
    );
    expect(checkFile({ name: `${'a'.repeat(196)}.xlsx`, size: 10 })).toBe(
      'El nombre pasa de 200 caracteres',
    );
  });
});
