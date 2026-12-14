// Lo que necesita la API de billing: la tabla, Stripe (si hay claves) y la clave pública de las
// sesiones, que se lee aparte: el webhook no tiene sesión y no la necesita.
import { createAccessTokenVerifier } from '@answertrail/auth';
import { awsClientConfig, getParameter, lazy, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ApiConfig } from '../config';
import type { BillingDeps } from '../domain/types';
import { createBillingStore } from '../store/billing-store';
import { createStripeApi, readStripeKeys } from '../stripe';

export const getDeps = lazy(async (): Promise<BillingDeps> => {
  const config = loadConfig(ApiConfig);
  return {
    ...createBillingStore(
      DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
      config.TABLE_NAME,
    ),
    // Las claves, y con ellas el cliente de Stripe, en cada petición (crearlo no abre conexiones).
    stripe: async () => {
      const keys = await readStripeKeys(config.STRIPE_PARAM);
      return keys && createStripeApi(keys);
    },
    webUrl: config.WEB_URL,
    now: () => new Date(),
  };
});

export const getVerifier = lazy(async () =>
  createAccessTokenVerifier(await getParameter(loadConfig(ApiConfig).JWT_PUBLIC_KEY_PARAM)),
);
