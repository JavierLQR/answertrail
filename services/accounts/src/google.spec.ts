import { describe, expect, it } from 'vitest';

import { createGoogleVerifier } from './google';

describe('createGoogleVerifier', () => {
  it('un token basura: 401 invalid-google-token', async () => {
    await expect(createGoogleVerifier('cid')('basura')).rejects.toMatchObject({
      status: 401,
      code: 'invalid-google-token',
    });
  });
});
