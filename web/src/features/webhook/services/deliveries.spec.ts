import type { WebhookDelivery } from '@answertrail/contracts';
import { describe, expect, it } from 'vitest';

import { deliveryResult } from './deliveries';

const delivery = (status: number | null, error: string | null): WebhookDelivery => ({
  deliveryId: 'dl_1',
  eventType: 'QuestionnaireApproved',
  questionnaireId: 'q_1',
  webhookId: 'ev_1',
  attempt: 1,
  status,
  durationMs: 10,
  error,
  url: 'https://erp.acme.com/hook',
  createdAt: '2026-12-13T10:00:00.000Z',
});

describe('el resultado de una entrega', () => {
  it('con respuesta: su código, y si fue un 2xx', () => {
    expect(deliveryResult(delivery(204, null))).toEqual({ text: 'HTTP 204', ok: true });
    expect(deliveryResult(delivery(500, null))).toEqual({ text: 'HTTP 500', ok: false });
    expect(deliveryResult(delivery(302, null))).toEqual({
      text: 'HTTP 302 (las redirecciones no se siguen)',
      ok: false,
    });
  });

  it('sin respuesta: el motivo en palabras; uno que no conocemos, tal cual', () => {
    expect(deliveryResult(delivery(null, 'timeout'))).toEqual({
      text: 'Sin respuesta en 5 s',
      ok: false,
    });
    expect(deliveryResult(delivery(null, 'blocked-address')).text).toBe(
      'Apunta a una dirección privada: no se envió',
    );
    expect(deliveryResult(delivery(null, 'EHOSTUNREACH')).text).toBe('EHOSTUNREACH');
  });
});
