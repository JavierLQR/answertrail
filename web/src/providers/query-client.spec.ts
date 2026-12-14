import { describe, expect, it, vi } from 'vitest';

import { ApiError, UnauthorizedError } from '../lib/api';
import { createQueryClient } from './query-client';

describe('createQueryClient', () => {
  it('una consulta que da 401 avisa de que no hay sesión', async () => {
    const onSignedOut = vi.fn();
    const client = createQueryClient(onSignedOut);
    await client
      .fetchQuery({ queryKey: ['x'], queryFn: () => Promise.reject(new UnauthorizedError()) })
      .catch(() => undefined);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it('una mutación que da 401 también', async () => {
    const onSignedOut = vi.fn();
    const client = createQueryClient(onSignedOut);
    await client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(new UnauthorizedError()) })
      .execute(undefined)
      .catch(() => undefined);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it('otros errores no', async () => {
    const onSignedOut = vi.fn();
    const client = createQueryClient(onSignedOut);
    await client
      .fetchQuery({ queryKey: ['y'], queryFn: () => Promise.reject(new ApiError(404, 'no')) })
      .catch(() => undefined);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('un error 4xx de la API no se reintenta; uno de red, hasta dos veces', () => {
    const retry = createQueryClient(vi.fn()).getDefaultOptions().queries?.retry as (
      failureCount: number,
      error: Error,
    ) => boolean;
    expect(retry(0, new UnauthorizedError())).toBe(false);
    expect(retry(0, new ApiError(404, 'no'))).toBe(false);
    expect(retry(0, new TypeError('Failed to fetch'))).toBe(true);
    expect(retry(2, new TypeError('Failed to fetch'))).toBe(false);
  });
});
