import { describe, expect, it } from 'vitest';

import { ApiKeyId, ApiKeyView, CreatedApiKey, CreateKeyBody } from './keys';

const KEY = 'k_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

describe('los contratos de las llaves', () => {
  it('CreateKeyBody: el nombre sin espacios alrededor, de 1 a 60 caracteres', () => {
    expect(CreateKeyBody.parse({ name: '  ERP de Acme ' })).toEqual({ name: 'ERP de Acme' });
    expect(CreateKeyBody.safeParse({ name: '   ' }).success).toBe(false);
    expect(CreateKeyBody.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
  });

  it('el id de una llave: k_ y un ULID', () => {
    expect(ApiKeyId.safeParse(KEY).success).toBe(true);
    expect(ApiKeyId.safeParse('k_1').success).toBe(false);
  });

  it('la vista de una llave nunca lleva el secreto; la recién creada, sí (una sola vez)', () => {
    const view = {
      keyId: KEY,
      name: 'ERP',
      prefix: 'at_ab12…',
      createdAt: '2026-12-13T10:00:00.000Z',
      createdBy: 'Ana',
    };
    expect(ApiKeyView.parse({ ...view, secret: 'at_secreto' })).toEqual(view);
    expect(CreatedApiKey.parse({ ...view, secret: 'at_secreto' }).secret).toBe('at_secreto');
  });
});
