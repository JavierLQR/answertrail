// Un Delivery de mentira para los tests de los consumidores: apunta las esperas y los reencolados.
import type { Delivery } from '@answertrail/contracts/bus';

export function fakeDelivery() {
  const retries: number[] = [];
  const requeued: number[] = [];
  const delivery = (
    receiveCount = 1,
    more: { errorCount?: number; remainingMs?: number } = {},
  ): Delivery => ({
    receiveCount,
    errorCount: more.errorCount ?? 0,
    remainingMs: () => more.remainingMs ?? Number.POSITIVE_INFINITY,
    retryIn: async (seconds) => {
      retries.push(seconds);
    },
    retryAfterError: async (delaySeconds) => {
      requeued.push(delaySeconds);
    },
  });
  return { delivery, retries, requeued };
}
