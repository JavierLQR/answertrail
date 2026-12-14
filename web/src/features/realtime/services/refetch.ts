import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Junta lo que hay que volver a pedir y lo pide `delayMs` después del último aviso (así el GET llega
 * cuando el servicio ya guardó lo que el aviso contaba), pero nunca más tarde de `maxWaitMs` desde el
 * primero: con muchas respuestas seguidas, un solo GET trae los textos de todas.
 */
export function createRefetcher(client: QueryClient, delayMs: number, maxWaitMs = 10_000) {
  const pending = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstAt: number | undefined;
  const flush = () => {
    timer = undefined;
    firstAt = undefined;
    for (const queryKey of pending.values())
      void client.invalidateQueries({ queryKey, exact: true });
    pending.clear();
  };
  return {
    schedule(keys: QueryKey[]) {
      for (const key of keys) pending.set(JSON.stringify(key), key);
      if (pending.size === 0) return;
      const now = Date.now();
      firstAt ??= now;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(delayMs, firstAt + maxWaitMs - now)));
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      firstAt = undefined;
      pending.clear();
    },
  };
}
