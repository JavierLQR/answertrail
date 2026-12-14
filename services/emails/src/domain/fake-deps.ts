// Solo para tests: unas EmailsDeps con todo en memoria. El reloj marca 2026-12-13T10:00:00Z y Brevo
// responde con el messageId "<m1@brevo>" (o falla, o no hay clave, según las opciones).
import type { Contact, EmailsDeps, OutgoingEmail, SendRecord } from './types';

type StoredContact = Contact & { removedAt?: string };

export function fakeEmailsDeps(
  options: { noKey?: boolean; fail?: Error; failFinishOnce?: boolean } = {},
) {
  const contacts = new Map<string, StoredContact>();
  const sends = new Map<string, SendRecord>();
  const sent: OutgoingEmail[] = [];
  let finishFailures = options.failFinishOnce ? 1 : 0;
  const deps: EmailsDeps = {
    saveContact: async (contact) => {
      const key = `${contact.companyId}#${contact.userId}`;
      const current = contacts.get(key);
      if (current?.removedAt) return; // como la tabla: una persona quitada no vuelve
      contacts.set(key, { ...current, ...contact });
    },
    removeContact: async (companyId, userId) => {
      const key = `${companyId}#${userId}`;
      const current = contacts.get(key);
      contacts.set(key, {
        ...(current ?? { companyId, userId, email: '', name: '', role: 'member' }),
        removedAt: '2026-12-13T10:00:00.000Z',
      });
    },
    getContact: async (companyId, userId) => {
      const contact = contacts.get(`${companyId}#${userId}`);
      return contact && !contact.removedAt ? contact : undefined;
    },
    listAdmins: async (companyId) =>
      [...contacts.values()]
        .filter((c) => c.companyId === companyId && c.role === 'admin' && !c.removedAt)
        .sort((a, b) => a.userId.localeCompare(b.userId)),
    claimSend: async (record, staleBefore) => {
      const key = `${record.companyId}#${record.eventId}`;
      const current = sends.get(key);
      if (current && current.status !== 'SENDING') return 'done';
      if (current && current.createdAt >= staleBefore) return 'busy';
      sends.set(key, record);
      return 'claimed';
    },
    finishSend: async (companyId, eventId, outcome) => {
      if (finishFailures > 0) {
        finishFailures -= 1;
        throw new Error('DynamoDB no contestó');
      }
      const key = `${companyId}#${eventId}`;
      sends.set(key, { ...(sends.get(key) as SendRecord), ...outcome });
    },
    releaseSend: async (companyId, eventId) => {
      sends.delete(`${companyId}#${eventId}`);
    },
    send: async (email) => {
      if (options.fail) throw options.fail;
      if (options.noKey) return { status: 'SKIPPED', reason: 'no-key' };
      sent.push(email);
      return { status: 'SENT', messageId: '<m1@brevo>' };
    },
    unsubscribeUrl: async (companyId, userId) =>
      `https://api.test/unsubscribe?token=${companyId}.${userId}`,
    webUrl: 'https://app.test',
    now: () => new Date('2026-12-13T10:00:00.000Z'),
  };
  return { deps, contacts, sends, sent };
}
