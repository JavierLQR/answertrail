// Lo que necesita la API de audit: la tabla y la clave pública de las sesiones.
import { createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { awsClientConfig, getParameter, lazy, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ApiConfig } from '../config';
import type { AuditStore } from '../domain/types';
import { createAuditStore } from '../store/audit-store';

export const getDeps = lazy(async (): Promise<{ store: AuditStore; verifyAccessToken: Verify }> => {
  const config = loadConfig(ApiConfig);
  const publicKey = await getParameter(config.JWT_PUBLIC_KEY_PARAM);
  return {
    store: createAuditStore(
      DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
      config.TABLE_NAME,
    ),
    verifyAccessToken: createAccessTokenVerifier(publicKey),
  };
});
