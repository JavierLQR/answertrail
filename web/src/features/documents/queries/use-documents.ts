import { replaceEqualDeep, useInfiniteQuery } from '@tanstack/react-query';

import { keepDocumentsAhead } from '@/lib/monotonic';
import { DOCUMENTS_KEY } from '@/lib/query-keys';

import { listDocuments } from '../services/documents';

/** Los documentos de la empresa, de 25 en 25 ("Cargar más" pide la página siguiente). */
export function useDocuments() {
  return useInfiniteQuery({
    queryKey: DOCUMENTS_KEY,
    queryFn: ({ pageParam }) => listDocuments(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Un GET más viejo que los avisos en vivo no hace retroceder ninguna fila.
    structuralSharing: (old, fresh) =>
      replaceEqualDeep(
        old,
        keepDocumentsAhead(old, fresh as Parameters<typeof keepDocumentsAhead>[1]),
      ),
  });
}
