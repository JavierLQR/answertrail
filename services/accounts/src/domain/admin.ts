import type { Principal } from '@answertrail/auth';
import { HttpError } from '@answertrail/lambda';

import type { Deps, UserRecord } from './types';

/**
 * Quien llama, leído de la tabla y no del JWT (con el nombre de su empresa): un admin quitado o
 * rebajado no sigue creando llaves ni invitaciones con su JWT viejo durante los minutos que le
 * quedan (esas durarían más que él).
 */
export async function currentAdmin(
  principal: Principal,
  deps: Deps,
): Promise<{ user: UserRecord; companyName: string }> {
  const found = await deps.getUserWithCompany(principal.companyId, principal.userId);
  if (found?.user.role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'Solo un admin puede hacer esto');
  }
  return found;
}
