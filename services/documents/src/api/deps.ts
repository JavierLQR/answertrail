// El punto donde se junta todo: la configuración, la clave pública, la tabla y S3. Los controllers
// piden aquí lo que necesitan en vez de recibirlo por el constructor.
import { randomUUID } from 'node:crypto';
import { createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { awsClientConfig, getParameter, lazy, loadConfig } from '@answertrail/lambda';
import { s3Clients } from '@answertrail/lambda/s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';

import { DocumentsApiConfig } from '../config';
import type { DocumentsDeps } from '../domain/types';
import { createDocumentsStore } from '../store/documents-store';
import { createDocumentFiles } from '../store/files';

type ApiDeps = DocumentsDeps & { verifyAccessToken: Verify };

/** Todo lo que necesita la API, construido una sola vez por contenedor (si falla, se reintenta). */
export const getDeps = lazy(build);

async function build(): Promise<ApiDeps> {
  const config = loadConfig(DocumentsApiConfig);
  const publicKey = await getParameter(config.JWT_PUBLIC_KEY_PARAM);
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
  const { s3, presignS3 } = s3Clients(config.UPLOADS_ENDPOINT);
  return {
    ...createDocumentsStore(doc, config.TABLE_NAME),
    ...createDocumentFiles({ s3, presignS3, bucket: config.BUCKET_NAME }),
    verifyAccessToken: createAccessTokenVerifier(publicKey),
    newDocumentId: () => `d_${ulid()}`,
    newCorrelationId: () => randomUUID(),
    now: () => new Date(),
  };
}
