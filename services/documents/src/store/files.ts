// Los archivos de documents en S3: el permiso de subida, leer el PDF, guardar su texto y borrar.
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

import { presignPost } from '@answertrail/lambda/s3';

import type { DocumentFiles } from '../domain/types';

/**
 * `presignS3` firma los permisos con la dirección de S3 que ve el navegador (en LocalStack, la de tu
 * máquina; desde la Lambda se ve otra). `s3` es el de siempre.
 */
export function createDocumentFiles(options: {
  s3: S3Client;
  presignS3: S3Client;
  bucket: string;
}): DocumentFiles {
  const { s3, presignS3, bucket } = options;
  return {
    presignUpload: (key, size) =>
      presignPost(presignS3, { bucket, key, size, contentType: 'application/pdf' }),

    async readFile(key) {
      const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!Body) throw new Error(`S3 devolvió ${key} sin contenido`);
      return Body.transformToByteArray();
    },

    async writeText(key, text) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: JSON.stringify(text),
          ContentType: 'application/json',
        }),
      );
    },

    async removeFiles(keys) {
      const { Errors = [] } = await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // DeleteObjects responde 200 aunque no pueda borrar alguno: los fallos van en Errors.
      if (Errors.length > 0) {
        throw new Error(
          `S3 no pudo borrar: ${Errors.map((e) => `${e.Key} (${e.Code})`).join(', ')}`,
        );
      }
    },
  };
}
