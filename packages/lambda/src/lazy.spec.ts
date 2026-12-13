import { describe, expect, it, vi } from 'vitest';

import { lazy } from './lazy';

describe('lazy', () => {
  it('construye una sola vez aunque lo pidan dos a la vez', async () => {
    const build = vi.fn(async () => ({}));
    const get = lazy(build);
    const [a, b] = await Promise.all([get(), get()]);
    expect(a).toBe(b);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('si falla, la siguiente llamada lo vuelve a intentar', async () => {
    const build = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('SSM caído'))
      .mockResolvedValueOnce('clave');
    const get = lazy(build);
    await expect(get()).rejects.toThrow('SSM caído');
    await expect(get()).resolves.toBe('clave');
    expect(build).toHaveBeenCalledTimes(2);
  });
});
