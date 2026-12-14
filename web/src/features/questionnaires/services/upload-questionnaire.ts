import type {
  CreateQuestionnaireUploadBody,
  QuestionnaireUploadTicket,
} from '@answertrail/contracts';

import { type DirectUploadSteps, directUpload } from '@/lib/direct-upload';

import { checkFile } from './check-file';

type UploadDeps = {
  createUpload(body: CreateQuestionnaireUploadBody): Promise<QuestionnaireUploadTicket>;
  uploadToS3: DirectUploadSteps['uploadToS3'];
  cancelUpload(id: string): Promise<boolean>;
};

/** Sube un Excel o CSV (ver directUpload) y devuelve el id del cuestionario, para abrirlo. */
export function uploadQuestionnaire(
  file: File,
  deps: UploadDeps,
  onProgress: (percent: number) => void,
): Promise<string> {
  return directUpload(
    file,
    {
      check: checkFile,
      create: async (body) => {
        const ticket = await deps.createUpload(body);
        return { id: ticket.questionnaire.id, upload: ticket.upload };
      },
      uploadToS3: deps.uploadToS3,
      remove: deps.cancelUpload,
    },
    onProgress,
  );
}
