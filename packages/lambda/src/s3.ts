// La subida directa a S3 con un POST prefirmado, aparte del índice: solo la cargan las APIs que suben
// archivos. Uso: import { presignPost } from '@answertrail/lambda/s3'.
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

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

/**
 * La URL para descargar un archivo de S3 (15 minutos), que el navegador guarda con `fileName`. El
 * nombre va también codificado (RFC 5987), así los acentos llegan bien.
 */
export async function presignGet(
  s3: S3Client,
  target: { bucket: string; key: string; fileName: string },
): Promise<{ url: string; expiresAt: string }> {
  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: target.bucket,
      Key: target.key,
      ResponseContentDisposition: attachmentDisposition(target.fileName),
    }),
    { expiresIn: UPLOAD_EXPIRES_SECONDS },
  );
  return { url, expiresAt: new Date(Date.now() + UPLOAD_EXPIRES_SECONDS * 1000).toISOString() };
}

/**
 * La cabecera Content-Disposition de una descarga: un nombre ASCII de reserva (sin acentos, sin
 * comillas) y el de verdad en UTF-8 (RFC 8187, que también exige codificar ' ( ) *). Un salto de
 * línea en el nombre no puede salirse de la cabecera.
 */
export function attachmentDisposition(fileName: string): string {
  const name = fileName.replace(/[\r\n]/g, ' ');
  const ascii = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
