import { describe, expect, it } from 'vitest';

import { checkFile } from './check-file';

describe('checkFile', () => {
  it('acepta un PDF', () => {
    expect(checkFile({ name: 'Política.PDF', size: 10 })).toBeNull();
  });

  it('rechaza otra extensión, un archivo vacío y más de 20 MB', () => {
    expect(checkFile({ name: 'foto.png', size: 10 })).toBe('Solo se aceptan PDF');
    expect(checkFile({ name: 'a.pdf', size: 0 })).toBe('El archivo está vacío');
    expect(checkFile({ name: 'a.pdf', size: 20 * 1024 * 1024 + 1 })).toBe('El PDF pasa de 20 MB');
    expect(checkFile({ name: `${'a'.repeat(197)}.pdf`, size: 10 })).toBe(
      'El nombre pasa de 200 caracteres',
    );
  });
});
