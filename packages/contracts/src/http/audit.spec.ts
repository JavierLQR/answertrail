import { describe, expect, it } from 'vitest';

import { AuditEntry, AuditPage } from './audit';

const entry = {
  id: 'ev-1',
  type: 'DocumentReceived',
  occurredAt: '2026-12-13T10:00:00.000Z',
  actor: { id: 'u_1', name: 'Ana', kind: 'person' },
  data: { documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW', fileName: 'politica.pdf' },
};

describe('GET /audit', () => {
  it('una entrada: qué, cuándo, quién (persona, llave, o nadie: Stripe o el sistema) y sus datos', () => {
    expect(AuditEntry.parse(entry)).toEqual(entry);
    const byKey = { ...entry, actor: { id: 'key:k_1', name: 'ERP', kind: 'key' } };
    expect(AuditEntry.parse(byKey)).toEqual(byKey);
    // Alguien que el historial no conoce: sin nombre.
    const unknown = { ...entry, actor: { id: 'u_9', name: null, kind: 'person' } };
    expect(AuditEntry.parse(unknown)).toEqual(unknown);
    expect(AuditEntry.parse({ ...entry, actor: null })).toMatchObject({ actor: null });
    // Un tipo que esta versión no conoce (se añadió o se retiró) no rompe la página: la web lo enseña
    // como "Otro cambio".
    expect(AuditEntry.parse({ ...entry, type: 'TipoNuevo' })).toMatchObject({ type: 'TipoNuevo' });
  });

  it('una página: de 25 en 25, con su cursor', () => {
    expect(AuditPage.parse({ items: [entry], nextCursor: 'c' })).toMatchObject({
      nextCursor: 'c',
    });
    expect(AuditPage.parse({ items: [], nextCursor: null })).toEqual({
      items: [],
      nextCursor: null,
    });
  });
});
