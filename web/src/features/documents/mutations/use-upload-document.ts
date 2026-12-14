import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { DOCUMENTS_KEY } from '../queries/use-documents';
import { uploadToS3 } from '@/lib/direct-upload';

import { createUpload, deleteDocument } from '../services/documents';
import { uploadDocument } from '../services/upload-document';

/** Sube un PDF con su porcentaje (ver uploadDocument). */
export function useUploadDocument() {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (file: File) =>
      uploadDocument(file, { createUpload, uploadToS3, deleteDocument }, setProgress),
    onSettled: () => {
      setProgress(null);
      return queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY });
    },
  });
  return { ...mutation, progress };
}
