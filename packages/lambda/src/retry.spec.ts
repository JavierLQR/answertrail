import { describe, expect, it, vi } from 'vitest';

import { retryOnConflict } from './dynamo';

/** El error que da DynamoDB cuando cancela una transacción, con un motivo por ítem. */
const cancelled = (...codes: string[]) =>
  Object.assign(new Error('Transaction cancelled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

describe('retryOnConflict', () => {
  it('un conflicto con otra transacción (TransactionConflict) se reintenta, hasta 3 veces', async () => {
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(cancelled('None', 'TransactionConflict'))
      .mockResolvedValueOnce('hecho');

    await expect(retryOnConflict(attempt)).resolves.toBe('hecho');
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('si una condición falló, no se reintenta: el error sale tal cual', async () => {
    const error = cancelled('ConditionalCheckFailed', 'TransactionConflict');
    const attempt = vi.fn<() => Promise<string>>().mockRejectedValue(error);

    await expect(retryOnConflict(attempt)).rejects.toBe(error);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('tres conflictos seguidos: se rinde con el último error', async () => {
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(cancelled('TransactionConflict'));

    await expect(retryOnConflict(attempt, 0)).rejects.toMatchObject({
      name: 'TransactionCanceledException',
    });
    expect(attempt).toHaveBeenCalledTimes(3);
  });
});
