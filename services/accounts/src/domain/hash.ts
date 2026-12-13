import { createHash } from 'node:crypto';

/**
 * La huella de un refresh token (sha256 en hexadecimal). En la tabla solo se guarda la huella:
 * quien lea la tabla no puede usar los tokens.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
