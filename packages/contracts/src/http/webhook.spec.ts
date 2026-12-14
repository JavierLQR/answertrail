import { describe, expect, it } from 'vitest';

import { WebhookBody, WebhookDelivery, WebhookResponse, WebhookSaved } from './webhook';

const view = {
  url: 'https://erp.acme.com/hooks/answertrail',
  secretPrefix: 'whsec_ab12…',
  secretCreatedAt: '2026-12-13T10:00:00.000Z',
  previousSecretExpiresAt: null,
};

describe('los contratos del webhook', () => {
  it('WebhookBody: una URL http o https de hasta 300 caracteres', () => {
    expect(WebhookBody.safeParse({ url: view.url }).success).toBe(true);
    expect(
      WebhookBody.safeParse({ url: 'http://r.lambda-url.localhost.localstack.cloud:4566/' })
        .success,
    ).toBe(true);
    for (const url of [
      'ftp://erp.acme.com/',
      'javascript:alert(1)',
      'erp.acme.com/hooks',
      `https://acme.com/${'a'.repeat(284)}`, // 301
    ]) {
      expect(WebhookBody.safeParse({ url }).success, url).toBe(false);
    }
  });

  it('GET /webhook: null si no hay; si hay, la URL y el prefijo del secreto, nunca el secreto', () => {
    expect(WebhookResponse.parse({ webhook: null })).toEqual({ webhook: null });
    expect(WebhookResponse.parse({ webhook: { ...view, secret: 'whsec_x' } })).toEqual({
      webhook: view,
    });
  });

  it('guardar o rotar: el secreto solo cuando se acaba de crear', () => {
    expect(WebhookSaved.parse({ webhook: view, secret: 'whsec_x' }).secret).toBe('whsec_x');
    expect(WebhookSaved.parse({ webhook: view, secret: null }).secret).toBeNull();
  });

  it('una entrega: con su código HTTP, o con su error si no hubo respuesta', () => {
    const delivery = {
      deliveryId: 'dl_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      eventType: 'QuestionnaireApproved',
      questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
      webhookId: 'ev_1',
      attempt: 1,
      status: 200,
      durationMs: 85,
      error: null,
      url: view.url,
      createdAt: '2026-12-13T10:00:00.000Z',
    };
    expect(WebhookDelivery.parse(delivery)).toEqual(delivery);
    const failed = { ...delivery, status: null, error: 'timeout' };
    expect(WebhookDelivery.parse(failed)).toEqual(failed);
  });
});
