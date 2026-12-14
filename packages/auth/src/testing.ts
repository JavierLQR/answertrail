// Solo para tests: qué rutas de un controller deja pasar el guard a cada rol. Usa el guard de verdad
// con un verificador de mentira, así cada servicio comprueba sus marcas (@AdminOnly, @AllowSystem)
// sin desplegar. Uso: expect(await routesFor('system', MyController)).toEqual(['get', 'list']).
import type { Role } from '@answertrail/contracts';
import type { ExecutionContext, Type } from '@nestjs/common';

import { createJwtGuard } from './jwt.guard';

export async function routesFor(role: Role, controller: Type): Promise<string[]> {
  const Guard = createJwtGuard(async () => async () => ({
    userId: 'u_test',
    companyId: 'test',
    role,
  }));
  const guard = new Guard();
  const passed: string[] = [];
  const prototype = controller.prototype as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(prototype)) {
    if (name === 'constructor') continue;
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer token' } }) }),
      getHandler: () => prototype[name],
      getClass: () => controller,
    } as unknown as ExecutionContext;
    try {
      await guard.canActivate(context);
      passed.push(name);
    } catch {
      // 403: este rol no pasa por esta ruta.
    }
  }
  return passed.sort();
}
