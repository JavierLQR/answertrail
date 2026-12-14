import { describe, expect, it } from 'vitest';

import { lastError } from './last-error';

const failed = new Error('no se pudo');

describe('lastError', () => {
  it('el error de la última acción intentada; si la última salió bien, ninguno', () => {
    expect(
      lastError([
        { submittedAt: 1, error: failed },
        { submittedAt: 2, error: null },
      ]),
    ).toBeNull();
    expect(
      lastError([
        { submittedAt: 3, error: failed },
        { submittedAt: 2, error: null },
      ]),
    ).toBe(failed);
  });

  it('sin acciones intentadas (submittedAt 0), ninguno', () => {
    expect(lastError([{ submittedAt: 0, error: null }])).toBeNull();
  });
});
