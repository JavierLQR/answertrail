import { describe, expect, it } from 'vitest';

import { readCookie } from './cookies';

describe('readCookie', () => {
  it('encuentra la cookie entre varias', () => {
    expect(readCookie('a=1; session=abc; b=2', 'session')).toBe('abc');
  });

  it('no confunde prefijos', () => {
    expect(readCookie('xsession=1', 'session')).toBeUndefined();
  });

  it('sin cabecera devuelve undefined', () => {
    expect(readCookie(undefined, 'session')).toBeUndefined();
  });
});
