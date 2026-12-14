// Los archivos de questionnaires en S3: el permiso de subida y leer el original.
import { presignPost } from '@answertrail/lambda/s3';
import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';

import type { QuestionnaireFiles, QuestionnaireFormat } from '../domain/types';

const CONTENT_TYPES: Record<QuestionnaireFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

/** `presignS3` firma con la dirección de S3 que ve el navegador; `s3` es el de siempre. */
export function createQuestionnaireFiles(options: {
  s3: S3Client;
  presignS3: S3Client;
  bucket: string;
}): QuestionnaireFiles {
  const { s3, presignS3, bucket } = options;
  return {
    presignUpload: (key, size, format) =>
      presignPost(presignS3, { bucket, key, size, contentType: CONTENT_TYPES[format] }),

    async readFile(key) {
      const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!Body) throw new Error(`S3 devolvió ${key} sin contenido`);
      return Body.transformToByteArray();
    },
  };
}
