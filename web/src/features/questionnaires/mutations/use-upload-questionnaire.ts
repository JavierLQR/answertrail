import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { uploadToS3 } from '@/lib/direct-upload';

import { QUESTIONNAIRES_KEY } from '../queries/use-questionnaires';
import { cancelUpload, createUpload } from '../services/questionnaires';
import { uploadQuestionnaire } from '../services/upload-questionnaire';

/** Sube un Excel o CSV con su porcentaje; da el id del cuestionario (ver uploadQuestionnaire). */
export function useUploadQuestionnaire() {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (file: File) =>
      uploadQuestionnaire(file, { createUpload, uploadToS3, cancelUpload }, setProgress),
    onSettled: () => {
      setProgress(null);
      return queryClient.invalidateQueries({ queryKey: QUESTIONNAIRES_KEY });
    },
  });
  return { ...mutation, progress };
}
