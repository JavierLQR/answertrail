// Qué hace el almacén cuando DynamoDB cancela una transacción. Con DynamoDB de verdad solo se puede
// provocar el fallo de una condición; los demás motivos se simulan con un cliente de mentira.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { createAccountsStore } from './accounts-store';

/** Un almacén cuyas transacciones se cancelan siempre, con un motivo por operación. */
const cancelling = (...codes: string[]) =>
  createAccountsStore(
    {
      send: () =>
        Promise.reject(
          new TransactionCanceledException({
            message: 'Transaction cancelled',
            $metadata: {},
            CancellationReasons: codes.map((Code) => ({ Code })),
          }),
        ),
    } as unknown as DynamoDBDocumentClient,
    'tabla',
  );

const record = { companyId: 'acme', userId: 'u_x', expiresAt: 2_000_000_000 };
const company = {
  companyId: 'acme',
  companyName: 'Acme',
  adminEmail: 'ana@acme.com',
  adminName: 'Ana',
};

describe('el almacén ante una transacción cancelada', () => {
  it('rotateRefresh: si falla la condición del borrado (el viejo ya no estaba), false', async () => {
    await expect(
      cancelling('ConditionalCheckFailed', 'None').rotateRefresh('viejo', 'nuevo', record),
    ).resolves.toBe(false);
  });

  it('rotateRefresh: cualquier otro motivo no es una carrera perdida y relanza el error', async () => {
    await expect(
      cancelling('None', 'ValidationError').rotateRefresh('viejo', 'nuevo', record),
    ).rejects.toBeInstanceOf(TransactionCanceledException);
  });

  it('createCompany: si falla la condición de la empresa, 409 company-exists', async () => {
    await expect(
      cancelling('ConditionalCheckFailed', 'None', 'None').createCompany(company),
    ).rejects.toMatchObject({ status: 409, code: 'company-exists' });
  });
});
