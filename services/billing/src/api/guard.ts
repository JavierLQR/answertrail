import { createJwtGuard } from '@answertrail/auth/nest';

import { getVerifier } from './deps';

/** Comprueba la sesión: `@UseGuards(JwtGuard)`. La clave pública solo se lee si hay token. */
export const JwtGuard = createJwtGuard(getVerifier);
