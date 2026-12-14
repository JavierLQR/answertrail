import type { Role } from '@answertrail/contracts';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { AdminOnly, AllowSystem } from './decorators';
import { createJwtGuard } from './jwt.guard';

class Routes {
  open() {}
  @AdminOnly()
  admin() {}
  @AllowSystem()
  readable() {}
}

@AdminOnly()
class AdminRoutes {
  any() {}
}

/** Qué responde el guard a alguien con este rol en esta ruta: "ok" o "403 forbidden". */
async function outcome(
  role: Role,
  handler: () => void,
  controller: object = Routes,
): Promise<string> {
  const Guard = createJwtGuard(async () => async () => ({
    userId: 'u_1',
    companyId: 'acme',
    role,
  }));
  const request = { headers: { authorization: 'Bearer token' } };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
  try {
    await new Guard().canActivate(context);
    return 'ok';
  } catch (error) {
    const { status, code } = error as { status?: number; code?: string };
    return `${status} ${code}`;
  }
}

const { open, admin, readable } = Routes.prototype;

describe('los roles en el guard', () => {
  it('una ruta sin marcar: las personas sí; una llave (system), 403 forbidden', async () => {
    expect(await outcome('admin', open)).toBe('ok');
    expect(await outcome('member', open)).toBe('ok');
    expect(await outcome('system', open)).toBe('403 forbidden');
  });

  it('@AdminOnly(): solo admin; member y system, 403 forbidden', async () => {
    expect(await outcome('admin', admin)).toBe('ok');
    expect(await outcome('member', admin)).toBe('403 forbidden');
    expect(await outcome('system', admin)).toBe('403 forbidden');
  });

  it('@AllowSystem(): las personas y también una llave', async () => {
    expect(await outcome('admin', readable)).toBe('ok');
    expect(await outcome('member', readable)).toBe('ok');
    expect(await outcome('system', readable)).toBe('ok');
  });

  it('@AdminOnly() en el controller vale para todas sus rutas', async () => {
    const { any } = AdminRoutes.prototype;
    expect(await outcome('admin', any, AdminRoutes)).toBe('ok');
    expect(await outcome('member', any, AdminRoutes)).toBe('403 forbidden');
  });
});
