import type { APIGatewayProxyEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';

import { withFullPath } from './full-path';

const event = (path: string, pathParameters: Record<string, string> | null) =>
  ({ path, pathParameters }) as unknown as APIGatewayProxyEvent;

describe('withFullPath', () => {
  it('en un {proxy+} anidado, el proxy pasa a ser la ruta completa', () => {
    const result = withFullPath(event('/auth/refresh', { proxy: 'refresh' }));
    expect(result.pathParameters).toEqual({ proxy: 'auth/refresh' });
    expect(result.path).toBe('/auth/refresh');
  });

  it('sin {proxy+} deja el evento como estaba', () => {
    const original = event('/me', null);
    expect(withFullPath(original)).toBe(original);
  });
});
