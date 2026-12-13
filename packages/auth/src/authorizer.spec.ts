import type { APIGatewayRequestAuthorizerEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';

import { authorizeRequest } from './authorizer';
import type { Principal } from './tokens';

const ana: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };

// Solo los campos que usa el authorizer. La cabecera va con mayúscula a propósito: API Gateway
// respeta cómo la escribió el cliente.
const event = (headers: Record<string, string>) =>
  ({
    type: 'REQUEST',
    methodArn: 'arn:aws:execute-api:us-east-1:000000000000:abc/dev/GET/me',
    headers,
  }) as unknown as APIGatewayRequestAuthorizerEvent;

const verifyOnly = (valid: string) => async (token: string) => {
  if (token !== valid) throw new Error('token inválido');
  return ana;
};

describe('authorizeRequest', () => {
  it('permite y pasa el principal en context', async () => {
    const result = await authorizeRequest(event({ Cookie: 'at_session=t' }), verifyOnly('t'));
    expect(result).toEqual({
      principalId: 'u_1',
      policyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Action: 'execute-api:Invoke',
            Effect: 'Allow',
            Resource: 'arn:aws:execute-api:us-east-1:000000000000:abc/dev/*',
          },
        ],
      },
      context: { userId: 'u_1', companyId: 'acme', role: 'admin' },
    });
  });

  it('con un token inválido lanza Unauthorized', async () => {
    await expect(
      authorizeRequest(event({ Cookie: 'at_session=falso' }), verifyOnly('t')),
    ).rejects.toThrow('Unauthorized');
  });
});
