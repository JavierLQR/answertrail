// Lo que necesita la API de usage: la tabla y la clave pública de las sesiones.
import { createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { awsClientConfig, getParameter, lazy, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ApiConfig } from '../config';
import type { UsageDeps } from '../domain/types';
import { createUsageStore } from '../store/usage-store';

export const getDeps = lazy(async (): Promise<UsageDeps & { verifyAccessToken: Verify }> => {
  const config = loadConfig(ApiConfig);
  const publicKey = await getParameter(config.JWT_PUBLIC_KEY_PARAM);
  return {
    ...createUsageStore(
      DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
      config.TABLE_NAME,
    ),
    verifyAccessToken: createAccessTokenVerifier(publicKey),
  };
});
