// La subida directa a S3 con un POST prefirmado, aparte del índice: solo la cargan las APIs que suben
// archivos. Uso: import { presignPost } from '@answertrail/lambda/s3'.
import { S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';

import { awsClientConfig } from './aws';

/**
 * Los dos clientes de S3 de una API que firma subidas: `s3` para leer y escribir, y `presignS3` para
 * firmar con la dirección de S3 que ve el navegador (en LocalStack, la de tu máquina; en AWS, ninguna
 * y vale la normal). forcePathStyle: LocalStack en localhost necesita las URLs como host/bucket/clave.
 */
export function s3Clients(uploadsEndpoint?: string): { s3: S3Client; presignS3: S3Client } {
  return {
    s3: new S3Client({ ...awsClientConfig(), forcePathStyle: true }),
    presignS3: new S3Client({
      ...awsClientConfig(),
      ...(uploadsEndpoint && { endpoint: uploadsEndpoint }),
      forcePathStyle: true,
    }),
  };
}

/** Cuánto vale un permiso de subida. */
const UPLOAD_EXPIRES_SECONDS = 15 * 60;

/**
 * El permiso para subir un archivo directo a S3 con un POST de formulario. Firmar no habla con S3:
 * solo arma el formulario y su firma. S3 comprobará la política al subir: esta clave, este tipo y
 * exactamente este tamaño.
 */
export async function presignPost(
  s3: S3Client,
  target: { bucket: string; key: string; size: number; contentType: string },
): Promise<{ url: string; fields: Record<string, string>; expiresAt: string }> {
  const { url, fields } = await createPresignedPost(s3, {
    Bucket: target.bucket,
    Key: target.key,
    Conditions: [
      ['content-length-range', target.size, target.size],
      ['eq', '$Content-Type', target.contentType],
    ],
    Fields: { 'Content-Type': target.contentType },
    Expires: UPLOAD_EXPIRES_SECONDS,
  });
  return {
    url,
    fields,
    expiresAt: new Date(Date.now() + UPLOAD_EXPIRES_SECONDS * 1000).toISOString(),
  };
}
