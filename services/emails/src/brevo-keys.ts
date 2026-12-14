// Las claves de Brevo, en SSM (las pone scripts/secrets.sh desde .env). Son opcionales: sin ellas
// todo funciona y los correos quedan apuntados como "SKIPPED no-key".
import { parseJson } from '@answertrail/contracts';
import { getParameter, logger } from '@answertrail/lambda';
import { z } from 'zod';

import { type OutgoingEmail, PermanentEmailError, type SendResult } from './domain/types';

const BrevoKeys = z.object({ apiKey: z.string().min(1), senderEmail: z.email() });
export type BrevoKeys = z.infer<typeof BrevoKeys>;

/** Las claves de `param`, o null si no hay (o no valen: lo dice el log, sin enseñarlas). */
export async function readBrevoKeys(param: string): Promise<BrevoKeys | null> {
  let text: string;
  try {
    text = await getParameter(param, { decrypt: true });
  } catch (error) {
    if (error instanceof Error && error.name === 'ParameterNotFound') return null;
    throw error;
  }
  try {
    return parseJson(BrevoKeys, text);
  } catch {
    logger.error('Las claves de Brevo de SSM no tienen la forma { apiKey, senderEmail }', {
      param,
    });
    return null;
  }
}

type Sender = (email: OutgoingEmail) => Promise<SendResult>;

/**
 * Envía con la clave de SSM y, si Brevo la rechaza (401/403), la olvida, la vuelve a leer y lo
 * intenta una vez más: la clave en caché puede ser la de antes de rotarla con secrets.sh.
 */
export function withKeyRefresh(
  read: () => Promise<BrevoKeys | null>,
  forget: () => void,
  senderFor: (keys: BrevoKeys | null) => Sender,
): Sender {
  return async (email) => {
    const keys = await read();
    try {
      return await senderFor(keys)(email);
    } catch (error) {
      const rejectedKey =
        error instanceof PermanentEmailError && (error.status === 401 || error.status === 403);
      if (!rejectedKey) throw error;
      forget();
      const fresh = await read();
      if (!fresh || fresh.apiKey === keys?.apiKey) throw error;
      return senderFor(fresh)(email);
    }
  };
}
