import type { APIGatewayAuthorizerResult, APIGatewayRequestAuthorizerEvent } from 'aws-lambda';

import { extractToken } from './authenticate';
import type { Verify } from './tokens';

/**
 * El authorizer de API Gateway: comprueba el JWT en la puerta, antes de que la petición llegue al
 * servicio. Si vale, deja pasar a todo el stage y pasa el principal en `context`; si no, API
 * Gateway responde 401. (En LocalStack no se ejecuta: ahí lo hace el guard de cada servicio.)
 */
export async function authorizeRequest(
  event: APIGatewayRequestAuthorizerEvent,
  verify: Verify,
): Promise<APIGatewayAuthorizerResult> {
  // API Gateway respeta cómo escribió el cliente cada cabecera: se pasan a minúsculas.
  const headers = Object.fromEntries(
    Object.entries(event.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  try {
    const token = extractToken(headers);
    if (!token) throw new Error('Falta el token');
    const principal = await verify(token);
    return {
      principalId: principal.userId,
      policyDocument: {
        Version: '2012-10-17',
        Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: stageArn(event) }],
      },
      context: { ...principal },
    };
  } catch {
    throw new Error('Unauthorized'); // el texto exacto que API Gateway convierte en un 401
  }
}

/** "arn:…:abc/dev/GET/me" → "arn:…:abc/dev/*": la política vale para todo el stage. */
function stageArn(event: APIGatewayRequestAuthorizerEvent): string {
  const [api, stage] = event.methodArn.split('/');
  return `${api}/${stage}/*`;
}
