import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type { Principal } from './tokens';

/** El usuario de la petición, el que dejó el guard: `@CurrentUser() user: Principal`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): Principal =>
    context.switchToHttp().getRequest<{ principal: Principal }>().principal,
);
