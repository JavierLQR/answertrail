import type { AuditedEvent, ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { handleAuditEvent } from './consumer';
import { fakeAuditStore } from './fake-deps';

const envelope = (eventId: string, companyId = 'acme') => ({
  eventId,
  occurredAt: '2026-12-13T10:00:00.000Z',
  companyId,
  actorId: 'u_1',
  correlationId: 'c-1',
  version: 1 as const,
});
const event = <T extends AuditedEvent>(
  type: T,
  data: ReceivedEvent<T>['data'],
  eventId = `ev-${type}`,
  companyId = 'acme',
) => ({ ...envelope(eventId, companyId), type, data }) as ReceivedEvent<T>;

describe('el consumer de audit', () => {
  it('un evento auditable → una entrada con su tipo, quién, cuándo y sus datos; repetido, una sola', async () => {
    const fake = fakeAuditStore();
    const received = event('DocumentReceived', {
      documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      fileName: 'politica.pdf',
    });
    await expect(handleAuditEvent(received, fake.store)).resolves.toBe('saved');
    await expect(handleAuditEvent(received, fake.store)).resolves.toBe('repeated');
    expect([...fake.entries.values()]).toEqual([
      {
        companyId: 'acme',
        eventId: 'ev-DocumentReceived',
        occurredAt: '2026-12-13T10:00:00.000Z',
        type: 'DocumentReceived',
        actorId: 'u_1',
        correlationId: 'c-1',
        data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
      },
    ]);
  });

  // Quien entra de verdad lo firma el relay con la propia persona (actorId = userId).
  const joined = (actorId: string | null, name = 'Eva', eventId = 'ev-1') => ({
    ...event('UserJoined', { userId: 'u_2', email: 'eva@acme.com', name, role: 'member' }, eventId),
    actorId,
  });

  it('UserJoined del relay (firmado por quien entra): anota "entró" y aprende el nombre', async () => {
    const fake = fakeAuditStore();
    await expect(handleAuditEvent(joined('u_2'), fake.store)).resolves.toBe('saved');
    await expect(handleAuditEvent(joined('u_2'), fake.store)).resolves.toBe('repeated');
    expect(fake.entries.size).toBe(1);
    expect([...fake.actors.values()]).toEqual([
      { companyId: 'acme', actorId: 'u_2', name: 'Eva', kind: 'person' },
    ]);
  });

  it('publish-users (UserJoined sin autor): aprende el nombre sin anotar "entró", aunque no la conociera', async () => {
    const fake = fakeAuditStore();
    await expect(handleAuditEvent(joined(null), fake.store)).resolves.toBe('known');
    await expect(handleAuditEvent(joined(null, 'Eva B.', 'ev-2'), fake.store)).resolves.toBe(
      'known',
    );
    expect(fake.entries.size).toBe(0);
    expect([...fake.actors.values()]).toEqual([
      { companyId: 'acme', actorId: 'u_2', name: 'Eva B.', kind: 'person' },
    ]);
  });

  it('si guardar la entrada falla después de aprender el nombre, el reintento sí la guarda', async () => {
    const fake = fakeAuditStore();
    const saveEntry = fake.store.saveEntry;
    fake.store.saveEntry = async () => {
      throw new Error('DynamoDB no contesta');
    };
    await expect(handleAuditEvent(joined('u_2'), fake.store)).rejects.toThrow();
    fake.store.saveEntry = saveEntry;
    await expect(handleAuditEvent(joined('u_2'), fake.store)).resolves.toBe('saved');
    expect(fake.entries.size).toBe(1);
  });

  it('ApiKeyCreated: la llave se conoce por su nombre (actúa como key:<keyId>)', async () => {
    const fake = fakeAuditStore();
    const keyId = 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
    await handleAuditEvent(event('ApiKeyCreated', { keyId, name: 'ERP' }), fake.store);
    expect([...fake.actors.values()]).toEqual([
      {
        companyId: 'acme',
        actorId: `key:${keyId}`,
        name: 'ERP',
        kind: 'key',
      },
    ]);
    expect(fake.entries.size).toBe(1);
  });

  it('cada empresa, lo suyo; Stripe o el sistema (actorId null) también quedan', async () => {
    const fake = fakeAuditStore();
    await handleAuditEvent(event('CreditsPurchased', { credits: 200 }, 'ev-a', 'acme'), fake.store);
    const noActor = {
      ...event('QuotaWarning', { used: 40, limit: 50 }, 'ev-b', 'beta'),
      actorId: null,
    };
    await handleAuditEvent(noActor, fake.store);
    await expect(fake.store.listEntries('acme')).resolves.toMatchObject({
      items: [{ type: 'CreditsPurchased' }],
    });
    await expect(fake.store.listEntries('beta')).resolves.toMatchObject({
      items: [{ type: 'QuotaWarning', actorId: null }],
    });
  });
});
