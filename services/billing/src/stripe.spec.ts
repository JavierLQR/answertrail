import { describe, expect, it } from 'vitest';

import { StripeKeys } from './stripe';

describe('las claves de Stripe que acepta billing', () => {
  it('solo de prueba: una clave real (sk_live_) cuenta como "sin claves"', () => {
    const webhookSecret = 'whsec_x';
    expect(StripeKeys.safeParse({ secretKey: 'sk_test_x', webhookSecret }).success).toBe(true);
    expect(StripeKeys.safeParse({ secretKey: 'rk_test_x', webhookSecret }).success).toBe(true);
    expect(StripeKeys.safeParse({ secretKey: 'sk_live_x', webhookSecret }).success).toBe(false);
    expect(StripeKeys.safeParse({ secretKey: 'rk_live_x', webhookSecret }).success).toBe(false);
    expect(StripeKeys.safeParse({ secretKey: 'sk_test_x', webhookSecret: 'x' }).success).toBe(
      false,
    );
  });
});
