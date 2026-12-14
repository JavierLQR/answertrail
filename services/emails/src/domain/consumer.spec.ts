import type { ReceivedEvent } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { handleEvent } from './consumer';
import { fakeEmailsDeps } from './fake-deps';
import { PermanentEmailError } from './types';

const envelope = {
  occurredAt: '2026-12-13T10:00:00.000Z',
  companyId: 'acme',
  correlationId: 'c-1',
  version: 1 as const,
};
const joined = (userId: string, name = 'Eva', eventId = `ev-joined-${userId}`) =>
  ({
    ...envelope,
    type: 'UserJoined',
    eventId,
    actorId: null,
    data: { userId, email: `${userId}@acme.com`, name, role: 'member' },
  }) satisfies ReceivedEvent<'UserJoined'>;
const removed = (userId: string) =>
  ({
    ...envelope,
    type: 'UserRemoved',
    eventId: `ev-removed-${userId}`,
    actorId: null,
    data: { userId, email: `${userId}@acme.com` },
  }) satisfies ReceivedEvent<'UserRemoved'>;
const invited = (expiresAt = '2026-12-20T10:00:00.000Z') =>
  ({
    ...envelope,
    type: 'UserInvited',
    eventId: 'ev-invited',
    actorId: 'u_1',
    data: {
      email: 'bob@acme.com',
      role: 'admin',
      expiresAt,
      inviterName: 'Ana',
      companyName: 'Acme',
    },
  }) satisfies ReceivedEvent<'UserInvited'>;
const ready = (actorId: string | null, eventId = 'ev-ready') =>
  ({
    ...envelope,
    type: 'QuestionnaireReady',
    eventId,
    actorId,
    data: { questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW', answered: 7, toReview: 2 },
  }) satisfies ReceivedEvent<'QuestionnaireReady'>;

/** Una entrega de SQS de mentira: en qué recepción va y las esperas que pide. */
function delivery(receiveCount = 1) {
  const waits: number[] = [];
  return { delivery: { receiveCount, retryIn: async (s: number) => void waits.push(s) }, waits };
}

describe('el consumer de emails', () => {
  it('UserJoined guarda el contacto; UserRemoved lo deja como quitado (ya no se lee)', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(joined('u_2'), delivery().delivery, fake.deps);
    await expect(fake.deps.getContact('acme', 'u_2')).resolves.toMatchObject({ name: 'Eva' });
    await handleEvent(removed('u_2'), delivery().delivery, fake.deps);
    await expect(fake.deps.getContact('acme', 'u_2')).resolves.toBeUndefined();
  });

  it('un UserJoined que llega tarde (tras su UserRemoved) no vuelve a dar de alta a nadie', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(removed('u_2'), delivery().delivery, fake.deps);
    await handleEvent(joined('u_2'), delivery(2).delivery, fake.deps);
    await expect(fake.deps.getContact('acme', 'u_2')).resolves.toBeUndefined();
  });

  it('un UserJoined repetido (publish-users otra vez) no borra que se dio de baja', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(joined('u_2'), delivery().delivery, fake.deps);
    fake.contacts.get('acme#u_2')!.unsubscribedAt = '2026-12-13T11:00:00.000Z';
    await handleEvent(joined('u_2', 'Eva B.', 'ev-otra'), delivery().delivery, fake.deps);
    expect(fake.contacts.get('acme#u_2')).toMatchObject({
      name: 'Eva B.',
      unsubscribedAt: '2026-12-13T11:00:00.000Z',
    });
  });

  it('UserInvited: la invitación, sin enlace de baja, con una clave de idempotencia fija para el evento', async () => {
    const fake = fakeEmailsDeps();
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('SENT');
    const [email] = fake.sent;
    expect(email).toMatchObject({
      to: { email: 'bob@acme.com' },
      subject: 'Ana te invitó a Acme en AnswerTrail',
      unsubscribeUrl: undefined,
      idempotencyKey: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
    });
    expect(email?.html).toContain('href="https://app.test/login"');
    expect(fake.sends.get('acme#ev-invited')).toMatchObject({
      template: 'invitation',
      status: 'SENT',
    });
    // El mismo evento da siempre la misma clave: Brevo no repite un correo ya aceptado.
    const again = fakeEmailsDeps();
    await handleEvent(invited(), delivery().delivery, again.deps);
    expect(again.sent[0]?.idempotencyKey).toBe(email?.idempotencyKey);
  });

  it('una invitación que ya caducó (llegó tarde a la cola) no se manda: SKIPPED expired', async () => {
    const fake = fakeEmailsDeps();
    const late = invited('2026-12-13T09:00:00.000Z');
    await expect(handleEvent(late, delivery().delivery, fake.deps)).resolves.toBe('SKIPPED');
    expect(fake.sent).toEqual([]);
    expect(fake.sends.get('acme#ev-invited')).toMatchObject({
      status: 'SKIPPED',
      reason: 'expired',
    });
  });

  it('un evento repetido (al menos una vez) no manda dos correos', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(invited(), delivery().delivery, fake.deps);
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('duplicate');
    expect(fake.sent).toHaveLength(1);
  });

  it('sin clave de Brevo: no sale nada y queda SKIPPED no-key', async () => {
    const fake = fakeEmailsDeps({ noKey: true });
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('SKIPPED');
    expect(fake.sends.get('acme#ev-invited')).toMatchObject({
      status: 'SKIPPED',
      reason: 'no-key',
    });
  });

  it('QuestionnaireReady: a quien lo subió, con sus números, su enlace y el de baja', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(joined('u_2'), delivery().delivery, fake.deps);
    await expect(handleEvent(ready('u_2'), delivery().delivery, fake.deps)).resolves.toBe('SENT');
    const [email] = fake.sent;
    expect(email).toMatchObject({
      to: { email: 'u_2@acme.com', name: 'Eva' },
      subject: 'Tu cuestionario está listo para revisar',
      unsubscribeUrl: 'https://api.test/unsubscribe?token=acme.u_2',
    });
    expect(email?.html).toContain('7 respondidas');
    expect(email?.html).toContain('questionnaire?id=q_01KCB8Z7V3M4N5P6Q7R8S9T0VW');
  });

  it('QuestionnaireReady antes que el UserJoined de quien lo subió: espera una vez; luego, SKIPPED no-contact', async () => {
    const fake = fakeEmailsDeps();
    const first = delivery(1);
    await expect(handleEvent(ready('u_9'), first.delivery, fake.deps)).rejects.toThrow();
    expect(first.waits).toEqual([120]);
    expect(fake.sends.has('acme#ev-ready')).toBe(false);
    await expect(handleEvent(ready('u_9'), delivery(2).delivery, fake.deps)).resolves.toBe(
      'SKIPPED',
    );
    expect(fake.sends.get('acme#ev-ready')).toMatchObject({
      status: 'SKIPPED',
      reason: 'no-contact',
    });
    // Sin actor no hay a quién esperar.
    await expect(
      handleEvent(ready(null, 'ev-sin-actor'), delivery().delivery, fake.deps),
    ).resolves.toBe('SKIPPED');
  });

  it('dado de baja: lo opcional no le llega (SKIPPED unsubscribed); la invitación sí sale', async () => {
    const fake = fakeEmailsDeps();
    await handleEvent(joined('u_2'), delivery().delivery, fake.deps);
    fake.contacts.get('acme#u_2')!.unsubscribedAt = '2026-12-13T11:00:00.000Z';
    await expect(handleEvent(ready('u_2'), delivery().delivery, fake.deps)).resolves.toBe(
      'SKIPPED',
    );
    expect(fake.sends.get('acme#ev-ready')).toMatchObject({ reason: 'unsubscribed' });
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('SENT');
  });

  it('Brevo dice que no y repetir no lo arregla: FAILED con el motivo, sin reintentar', async () => {
    const fake = fakeEmailsDeps({ fail: new PermanentEmailError(401, 'Brevo 401: Key not found') });
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('FAILED');
    expect(fake.sends.get('acme#ev-invited')).toMatchObject({
      status: 'FAILED',
      reason: 'Brevo 401: Key not found',
    });
  });

  it('Brevo caído (5xx, 429, timeout): se suelta la reserva y se espera cada vez el doble', async () => {
    const fake = fakeEmailsDeps({ fail: new Error('Brevo 503') });
    for (const [receiveCount, wait] of [
      [1, 60],
      [3, 240],
      [10, 3600],
    ] as const) {
      const attempt = delivery(receiveCount);
      await expect(handleEvent(invited(), attempt.delivery, fake.deps)).rejects.toThrow(
        'Brevo 503',
      );
      expect(attempt.waits).toEqual([wait]);
      expect(fake.sends.has('acme#ev-invited')).toBe(false);
    }
  });

  it('Brevo lo aceptó pero apuntarlo falló: la reserva se queda (no se reenvía al momento)', async () => {
    const fake = fakeEmailsDeps({ failFinishOnce: true });
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).rejects.toThrow();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sends.get('acme#ev-invited')).toMatchObject({ status: 'SENDING' });
    const retry = delivery(2);
    await expect(handleEvent(invited(), retry.delivery, fake.deps)).rejects.toThrow();
    expect(retry.waits).toEqual([60]); // la reserva está fresca: espera
    expect(fake.sent).toHaveLength(1);
  });

  it('otro envío del mismo evento en curso: espera un minuto; uno abandonado se retoma', async () => {
    const fake = fakeEmailsDeps();
    fake.sends.set('acme#ev-invited', {
      companyId: 'acme',
      eventId: 'ev-invited',
      template: 'invitation',
      to: 'bob@acme.com',
      status: 'SENDING',
      createdAt: '2026-12-13T09:59:30.000Z',
      expiresAt: 1,
    });
    const busy = delivery();
    await expect(handleEvent(invited(), busy.delivery, fake.deps)).rejects.toThrow();
    expect(busy.waits).toEqual([60]);
    expect(fake.sent).toEqual([]);

    fake.sends.get('acme#ev-invited')!.createdAt = '2026-12-13T09:57:00.000Z';
    await expect(handleEvent(invited(), delivery().delivery, fake.deps)).resolves.toBe('SENT');
  });
});
