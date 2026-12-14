// Los archivos de questionnaires en S3: el permiso de subida, leer el original, y guardar y dar a
// descargar el Excel exportado.
import { presignGet, presignPost } from '@answertrail/lambda/s3';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';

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

    async writeExport(key, bytes) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: bytes,
          ContentType: CONTENT_TYPES.xlsx,
        }),
      );
    },

    presignDownload: (key, fileName) => presignGet(presignS3, { bucket, key, fileName }),
  };
}
