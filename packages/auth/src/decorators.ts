import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';

import type { Principal } from './tokens';

/** El usuario de la petición, el que dejó el guard: `@CurrentUser() user: Principal`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): Principal =>
    context.switchToHttp().getRequest<{ principal: Principal }>().principal,
);

export const ADMIN_ONLY = 'answertrail:admin-only';
export const ALLOW_SYSTEM = 'answertrail:allow-system';

/** Solo un admin (en una ruta o en todo el controller): equipo, llaves y webhook. */
export const AdminOnly = () => SetMetadata(ADMIN_ONLY, true);

/**
 * Una llave de API (`system`) también puede. Sin esto, el guard le responde 403: si se filtra la
 * llave de un cliente, solo sirve donde se marcó a propósito.
 */
export const AllowSystem = () => SetMetadata(ALLOW_SYSTEM, true);
