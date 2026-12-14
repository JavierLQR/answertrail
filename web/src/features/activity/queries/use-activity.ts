import { useInfiniteQuery } from '@tanstack/react-query';

import { listActivity } from '../services/activity';

/** El historial de la empresa, de 25 en 25 ("Cargar más" pide la página siguiente). */
export function useActivity() {
  return useInfiniteQuery({
    queryKey: ['audit'],
    queryFn: ({ pageParam }) => listActivity(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
