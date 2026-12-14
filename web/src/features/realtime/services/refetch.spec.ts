import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRefetcher } from './refetch';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createRefetcher', () => {
  it('junta lo pedido en 3 s y lo vuelve a pedir una vez por clave', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const refetcher = createRefetcher(client, 3000);

    refetcher.schedule([['questionnaires', 'q_1']]);
    refetcher.schedule([['questionnaires', 'q_1'], ['documents']]);
    expect(invalidate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3000);
    expect(invalidate.mock.calls).toEqual([
      [{ queryKey: ['questionnaires', 'q_1'], exact: true }],
      [{ queryKey: ['documents'], exact: true }],
    ]);
  });

  it('al cerrar, lo que quedaba pendiente ya no se pide', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const refetcher = createRefetcher(client, 3000);

    refetcher.schedule([['documents']]);
    refetcher.cancel();
    vi.advanceTimersByTime(3000);

    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('createRefetcher: tras el último aviso', () => {
  it('espera 3 s después del último aviso, pero no más de 10 s desde el primero', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const refetcher = createRefetcher(client, 3000, 10_000);

    refetcher.schedule([['documents']]);
    vi.advanceTimersByTime(2000);
    refetcher.schedule([['documents']]); // otro aviso: vuelve a esperar 3 s
    vi.advanceTimersByTime(2000);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(invalidate).toHaveBeenCalledTimes(1);

    // Avisos cada 2 s sin parar: a los 10 s del primero, se pide igual.
    invalidate.mockClear();
    for (let second = 0; second < 12; second += 2) {
      refetcher.schedule([['documents']]);
      vi.advanceTimersByTime(2000);
    }
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
