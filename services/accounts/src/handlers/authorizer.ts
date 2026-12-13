// La Lambda `authorizer`: API Gateway la llama antes de cada ruta protegida para comprobar el JWT.
import { authorizeRequest, createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { getParameter, lazy, loadConfig } from '@answertrail/lambda';
import type { APIGatewayAuthorizerResult, APIGatewayRequestAuthorizerEvent } from 'aws-lambda';

import { AuthorizerConfig } from '../config';

/** El verificador se crea una vez por contenedor; si falla, la siguiente llamada reintenta. */
const getVerify = lazy(async (): Promise<Verify> => {
  const { JWT_PUBLIC_KEY_PARAM } = loadConfig(AuthorizerConfig);
  return createAccessTokenVerifier(await getParameter(JWT_PUBLIC_KEY_PARAM));
});

export const handler = async (
  event: APIGatewayRequestAuthorizerEvent,
): Promise<APIGatewayAuthorizerResult> => authorizeRequest(event, await getVerify());
