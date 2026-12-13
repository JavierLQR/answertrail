import type { Principal } from '@answertrail/auth';
import type { MeResponse } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import type { Deps } from './types';

/** Quién eres y de qué empresa, leído de la tabla (no del token, que puede estar desfasado). */
export async function getMe(principal: Principal, deps: Deps): Promise<MeResponse> {
  const found = await deps.getUserWithCompany(principal.companyId, principal.userId);
  if (!found) throw new HttpError(401, 'user-removed', 'Ya no tienes acceso a esta empresa');
  const { user, companyName } = found;
  return {
    userId: user.userId,
    email: user.email,
    name: user.name,
    role: user.role,
    companyId: user.companyId,
    companyName,
  };
}
