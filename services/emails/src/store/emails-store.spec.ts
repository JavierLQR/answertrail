// Qué hace el almacén en una carrera que DynamoDB de verdad no deja provocar a voluntad: se simula
// con un cliente de mentira.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';

import { createEmailsStore } from './emails-store';

describe('el almacén de emails', () => {
  it('claimSend: si la reserva de otro desapareció entre no poder escribirla y leerla, "busy"', async () => {
    // El PutItem condicionado falla (otro la tenía) y, al leerla, ya no está: la soltó.
    const doc = {
      send: async (command: { constructor: { name: string } }) => {
        if (command.constructor.name === 'PutCommand') {
          throw Object.assign(new Error('The conditional request failed'), {
            name: 'ConditionalCheckFailedException',
          });
        }
        return {};
      },
    } as unknown as DynamoDBDocumentClient;
    const record = {
      companyId: 'acme',
      eventId: 'ev_1',
      template: 'invitation' as const,
      to: 'bob@acme.com',
      status: 'SENDING' as const,
      createdAt: '2026-12-13T10:00:00.000Z',
      expiresAt: 2_000_000_000,
    };
    const store = createEmailsStore(doc, 'tabla');
    await expect(store.claimSend(record, '2026-12-13T09:58:00.000Z')).resolves.toBe('busy');
  });
});
