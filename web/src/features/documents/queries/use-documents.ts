import { useInfiniteQuery } from '@tanstack/react-query';

import { listDocuments } from '../services/documents';

export const DOCUMENTS_KEY = ['documents'];

/** Los documentos de la empresa, de 25 en 25 ("Cargar más" pide la página siguiente). */
export function useDocuments() {
  return useInfiniteQuery({
    queryKey: DOCUMENTS_KEY,
    queryFn: ({ pageParam }) => listDocuments(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
