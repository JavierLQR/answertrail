// Lo que necesita la API de la baja: el secreto de los enlaces (solo se lee si el token tiene forma
// de token) y la tabla.
import { awsClientConfig, getParameter, lazy, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ApiConfig } from '../config';
import type { UnsubscribeDeps } from '../domain/unsubscribe';
import { createEmailsStore } from '../store/emails-store';

export const getDeps = lazy(async (): Promise<UnsubscribeDeps> => {
  const config = loadConfig(ApiConfig);
  const store = createEmailsStore(
    DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
    config.TABLE_NAME,
  );
  return {
    secret: () => getParameter(config.UNSUBSCRIBE_SECRET_PARAM, { decrypt: true }),
    unsubscribe: store.unsubscribe,
    now: () => new Date(),
  };
});
