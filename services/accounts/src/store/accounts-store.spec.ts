// Qué hace el almacén cuando DynamoDB cancela una transacción. Con DynamoDB de verdad solo se puede
// provocar el fallo de una condición; los demás motivos se simulan con un cliente de mentira.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { createAccountsStore, toAccountsChange } from './accounts-store';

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

describe('toAccountsChange: un cambio crudo del stream → la persona o la invitación', () => {
  it('una invitación nueva, con sus claves ya traducidas', () => {
    const newImage = {
      PK: 'COMPANY#acme',
      SK: 'INVITE#eva@acme.com',
      type: 'invite',
      role: 'member',
      invitedBy: 'u_1',
      expiresAt: 1_800_000_000,
      invitedByName: 'Ana',
      companyName: 'Acme',
    };
    expect(toAccountsChange({ eventName: 'INSERT', newImage })).toEqual({
      kind: 'invite',
      eventName: 'INSERT',
      old: undefined,
      new: {
        companyId: 'acme',
        email: 'eva@acme.com',
        role: 'member',
        invitedBy: 'u_1',
        expiresAt: 1_800_000_000,
        invitedByName: 'Ana',
        companyName: 'Acme',
      },
    });
  });

  it('una persona que sale: solo trae la imagen de antes', () => {
    const oldImage = {
      PK: 'COMPANY#acme',
      SK: 'USER#u_2',
      type: 'user',
      email: 'eva@acme.com',
      name: 'Eva',
      role: 'member',
    };
    expect(toAccountsChange({ eventName: 'REMOVE', oldImage })).toEqual({
      kind: 'user',
      eventName: 'REMOVE',
      old: { companyId: 'acme', userId: 'u_2', email: 'eva@acme.com', name: 'Eva', role: 'member' },
      new: undefined,
    });
  });

  it('lo demás (la empresa, las fichas de búsqueda, las llaves, los refresh): nada', () => {
    const refresh = {
      PK: 'REFRESH#x',
      SK: 'REFRESH',
      type: 'refresh',
      companyId: 'acme',
      userId: 'u_1',
      expiresAt: 1,
    };
    expect(toAccountsChange({ eventName: 'INSERT', newImage: refresh })).toBeUndefined();
  });
});

describe('toAccountsChange: las llaves (fase 4, para el historial)', () => {
  it('una llave nueva y una borrada, con quién (su id) y sin perder su nombre', () => {
    const image = {
      PK: 'COMPANY#acme',
      SK: 'KEY#k_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      type: 'key',
      name: 'ERP',
      prefix: 'at_abc…',
      hash: 'h',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
      createdById: 'u_1',
    };
    expect(toAccountsChange({ eventName: 'INSERT', newImage: image })).toMatchObject({
      kind: 'key',
      new: { companyId: 'acme', keyId: 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW', createdById: 'u_1' },
    });
    expect(
      toAccountsChange({ eventName: 'REMOVE', oldImage: { ...image, deletedBy: 'u_3' } }),
    ).toMatchObject({ kind: 'key', old: { name: 'ERP', deletedBy: 'u_3' } });
  });
});
