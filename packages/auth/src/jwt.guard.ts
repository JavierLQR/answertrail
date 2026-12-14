import { HttpError } from '@answertrail/lambda';
import { type CanActivate, type ExecutionContext, Injectable, type Type } from '@nestjs/common';

import { authenticate } from './authenticate';
import { ADMIN_ONLY, ALLOW_SYSTEM } from './decorators';
import type { Principal, Verify } from './tokens';

/** Lo que el guard lee de la petición y lo que deja en ella. */
type GuardedRequest = {
  headers: { cookie?: string; authorization?: string };
  principal?: Principal;
};

/**
 * Crea el guard de un servicio: comprueba la sesión y el rol, y deja el principal en
 * `request.principal`. Una llave (`system`) solo pasa por las rutas con `@AllowSystem()`, y las de
 * `@AdminOnly()` solo las pasa un admin.
 * Recibe cómo conseguir el verificador porque cada servicio lee la clave pública a su manera.
 * Uso: `export const JwtGuard = createJwtGuard(() => getVerify())` y `@UseGuards(JwtGuard)`.
 */
export function createJwtGuard(getVerify: () => Promise<Verify>): Type<CanActivate> {
  @Injectable()
  class JwtGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const request = context.switchToHttp().getRequest<GuardedRequest>();
      const { cookie, authorization } = request.headers;
      const principal = await authenticate({ cookie, authorization }, getVerify);
      // La marca puede ir en la ruta o en todo el controller. Sin DI: se lee con Reflect, que es
      // lo que hace el Reflector de Nest.
      const marked = (key: string) =>
        Reflect.getMetadata(key, context.getHandler()) === true ||
        Reflect.getMetadata(key, context.getClass()) === true;
      if (principal.role === 'system' && !marked(ALLOW_SYSTEM)) {
        throw new HttpError(403, 'forbidden', 'Una llave de API no puede hacer esto');
      }
      if (principal.role !== 'admin' && marked(ADMIN_ONLY)) {
        throw new HttpError(403, 'forbidden', 'Solo un admin puede hacer esto');
      }
      request.principal = principal;
      return true;
    }
  }
  return JwtGuard;
}
