// El punto donde se junta todo: la configuración, las claves de SSM, la tabla y Google. Los
// controllers piden aquí lo que necesitan en vez de recibirlo por el constructor.
import { randomBytes } from 'node:crypto';
import { createAccessTokenSigner, createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { awsClientConfig, getParameter, loadConfig } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { AccountsConfig } from '../config';
import type { Deps } from '../domain/types';
import { createGoogleVerifier } from '../google';
import { createAccountsStore } from '../store/accounts-store';
import type { CookieOptions } from './cookies';

type ApiDeps = Deps & { verifyAccessToken: Verify; cookieOptions: CookieOptions };

let deps: Promise<ApiDeps> | undefined;

/** Todo lo que necesita la API, construido una sola vez por contenedor de Lambda. */
export function getDeps(): Promise<ApiDeps> {
  if (!deps) {
    deps = build();
    deps.catch(() => (deps = undefined)); // si falla (SSM caído…), la siguiente petición reintenta
  }
  return deps;
}

async function build(): Promise<ApiDeps> {
  const config = loadConfig(AccountsConfig);
  const [privateKey, publicKey] = await Promise.all([
    getParameter(config.JWT_PRIVATE_KEY_PARAM, { decrypt: true }),
    getParameter(config.JWT_PUBLIC_KEY_PARAM),
  ]);
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
  return {
    ...createAccountsStore(doc, config.TABLE_NAME),
    verifyGoogleToken: createGoogleVerifier(config.GOOGLE_CLIENT_ID),
    signAccessToken: createAccessTokenSigner(privateKey),
    verifyAccessToken: createAccessTokenVerifier(publicKey),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    newToken: () => randomBytes(32).toString('base64url'),
    cookieOptions: { secure: config.COOKIE_SECURE, pathPrefix: config.COOKIE_PATH_PREFIX },
  };
}
