import { describe, expect, it, vi } from 'vitest';

import { authenticate } from './authenticate';
import type { Principal } from './tokens';

const ana: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };

describe('authenticate', () => {
  it('usa la cookie at_session', async () => {
    const verify = vi.fn(async () => ana);
    await expect(
      authenticate({ cookie: 'a=1; at_session=abc' }, async () => verify),
    ).resolves.toEqual(ana);
    expect(verify).toHaveBeenCalledWith('abc');
  });

  it('sin cookie, usa Authorization: Bearer', async () => {
    const verify = vi.fn(async () => ana);
    await authenticate({ authorization: 'Bearer xyz' }, async () => verify);
    expect(verify).toHaveBeenCalledWith('xyz');
  });

  it('sin token: 401 unauthorized sin pedir el verificador', async () => {
    const getVerify = vi.fn();
    await expect(authenticate({}, getVerify)).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(getVerify).not.toHaveBeenCalled();
  });
});
