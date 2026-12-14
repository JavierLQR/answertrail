import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { listAudit } from './audit-view';
import { fakeAuditStore } from './fake-deps';
import type { AuditRecord } from './types';

const ana: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };
const record = (overrides: Partial<AuditRecord>): AuditRecord => ({
  companyId: 'acme',
  eventId: 'ev-1',
  occurredAt: '2026-12-13T10:00:00.000Z',
  type: 'DocumentReceived',
  actorId: 'u_1',
  correlationId: 'c-1',
  data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
  ...overrides,
});

describe('GET /audit', () => {
  it('cada entrada con el nombre de quien actuó: una persona, una llave, alguien sin nombre o nadie', async () => {
    const fake = fakeAuditStore();
    await fake.store.saveActor({ companyId: 'acme', actorId: 'u_1', name: 'Ana', kind: 'person' });
    await fake.store.saveActor({ companyId: 'acme', actorId: 'key:k_1', name: 'ERP', kind: 'key' });
    await fake.store.saveEntry(record({}));
    await fake.store.saveEntry(
      record({ eventId: 'ev-2', occurredAt: '2026-12-13T10:01:00.000Z', actorId: 'key:k_1' }),
    );
    await fake.store.saveEntry(
      record({ eventId: 'ev-3', occurredAt: '2026-12-13T10:02:00.000Z', actorId: 'u_9' }),
    );
    await fake.store.saveEntry(
      record({
        eventId: 'ev-4',
        occurredAt: '2026-12-13T10:03:00.000Z',
        type: 'CreditsPurchased',
        actorId: null,
        data: { credits: 200 },
      }),
    );
    const page = await listAudit(ana, undefined, fake.store);
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((item) => [item.id, item.actor])).toEqual([
      ['ev-4', null],
      ['ev-3', { id: 'u_9', name: null, kind: 'person' }],
      ['ev-2', { id: 'key:k_1', name: 'ERP', kind: 'key' }],
      ['ev-1', { id: 'u_1', name: 'Ana', kind: 'person' }],
    ]);
    expect(page.items[3]).toEqual({
      id: 'ev-1',
      type: 'DocumentReceived',
      occurredAt: '2026-12-13T10:00:00.000Z',
      actor: { id: 'u_1', name: 'Ana', kind: 'person' },
      data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
    });
  });

  it('los hitos del sistema salen sin actor, aunque el evento lleve a quien subió el archivo', async () => {
    const fake = fakeAuditStore();
    await fake.store.saveActor({ companyId: 'acme', actorId: 'u_1', name: 'Ana', kind: 'person' });
    const qnr = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
    await fake.store.saveEntry(
      record({
        type: 'QuestionnaireReady',
        data: { questionnaireId: qnr, answered: 3, toReview: 0 },
      }),
    );
    await fake.store.saveEntry(
      record({ eventId: 'ev-2', type: 'QuestionnaireApproved', data: { questionnaireId: qnr } }),
    );
    const { items } = await listAudit(ana, undefined, fake.store);
    expect(items.map((item) => [item.type, item.actor?.name ?? null])).toEqual([
      ['QuestionnaireApproved', 'Ana'],
      ['QuestionnaireReady', null],
    ]);
  });

  it('solo lo de la empresa de quien pregunta, y de 25 en 25 con cursor', async () => {
    const fake = fakeAuditStore();
    for (let n = 1; n <= 26; n += 1) {
      await fake.store.saveEntry(
        record({
          eventId: `ev-${n}`,
          occurredAt: new Date(Date.UTC(2026, 11, 13, 10, n)).toISOString(),
        }),
      );
    }
    await fake.store.saveEntry(record({ companyId: 'beta', eventId: 'ev-beta' }));
    const first = await listAudit(ana, undefined, fake.store);
    expect(first.items).toHaveLength(25);
    const second = await listAudit(ana, first.nextCursor!, fake.store);
    expect(second).toMatchObject({ items: [{ id: 'ev-1' }], nextCursor: null });
    const beto: Principal = { userId: 'u_8', companyId: 'beta', role: 'admin' };
    await expect(listAudit(beto, undefined, fake.store)).resolves.toMatchObject({
      items: [{ id: 'ev-beta' }],
    });
  });
});
