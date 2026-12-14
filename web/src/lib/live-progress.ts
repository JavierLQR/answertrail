import { skipToken, useQuery } from '@tanstack/react-query';

import { liveProgressKey } from './query-keys';

export type LiveProgress = { done: number; total: number; waitingUntil?: string };

/** El avance del indexado de un documento, tal como lo dejan los avisos en vivo (no hay GET). */
export function useLiveProgress(documentId: string): LiveProgress | undefined {
  return useQuery<LiveProgress>({ queryKey: liveProgressKey(documentId), queryFn: skipToken }).data;
}
