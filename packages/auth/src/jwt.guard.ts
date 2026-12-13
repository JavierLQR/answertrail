import { type CanActivate, type ExecutionContext, Injectable, type Type } from '@nestjs/common';

import { authenticate } from './authenticate';
import type { Principal, Verify } from './tokens';

/** Lo que el guard lee de la petición y lo que deja en ella. */
type GuardedRequest = {
  headers: { cookie?: string; authorization?: string };
  principal?: Principal;
};

/**
 * Crea el guard de un servicio: comprueba la sesión y deja el principal en `request.principal`.
 * Recibe cómo conseguir el verificador porque cada servicio lee la clave pública a su manera.
 * Uso: `export const JwtGuard = createJwtGuard(() => getVerify())` y `@UseGuards(JwtGuard)`.
 */
export function createJwtGuard(getVerify: () => Promise<Verify>): Type<CanActivate> {
  @Injectable()
  class JwtGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const request = context.switchToHttp().getRequest<GuardedRequest>();
      const { cookie, authorization } = request.headers;
      request.principal = await authenticate({ cookie, authorization }, getVerify);
      return true;
    }
  }
  return JwtGuard;
}
