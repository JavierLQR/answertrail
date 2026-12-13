// La Lambda `authorizer`: API Gateway la llama antes de cada ruta protegida para comprobar el JWT.
import { authorizeRequest, createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { getParameter, loadConfig } from '@answertrail/lambda';
import type { APIGatewayAuthorizerResult, APIGatewayRequestAuthorizerEvent } from 'aws-lambda';

import { AuthorizerConfig } from '../config';

let verify: Promise<Verify> | undefined;

/** El verificador se crea una vez por contenedor; si falla, la siguiente llamada reintenta. */
function getVerify(): Promise<Verify> {
  if (!verify) {
    const { JWT_PUBLIC_KEY_PARAM } = loadConfig(AuthorizerConfig);
    verify = getParameter(JWT_PUBLIC_KEY_PARAM).then(createAccessTokenVerifier);
    verify.catch(() => (verify = undefined));
  }
  return verify;
}

export const handler = async (
  event: APIGatewayRequestAuthorizerEvent,
): Promise<APIGatewayAuthorizerResult> => authorizeRequest(event, await getVerify());
