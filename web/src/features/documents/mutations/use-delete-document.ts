import { useMutation, useQueryClient } from '@tanstack/react-query';

import { DOCUMENTS_KEY } from '../queries/use-documents';
import { deleteDocument } from '../services/documents';

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY }),
  });
}
