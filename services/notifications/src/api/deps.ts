// El punto donde se junta todo: la configuración, la clave pública de las sesiones y Pusher.
import { createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { getParameter, lazy, loadConfig } from '@answertrail/lambda';

import { RealtimeApiConfig } from '../config';
import type { RealtimeDeps } from '../domain/realtime-auth';
import { pusherFrom } from '../pusher';

type ApiDeps = RealtimeDeps & { verifyAccessToken: Verify };

/** Todo lo que necesita la API, construido una sola vez por contenedor (si falla, se reintenta). */
export const getDeps = lazy(async (): Promise<ApiDeps> => {
  const config = loadConfig(RealtimeApiConfig);
  const publicKey = await getParameter(config.JWT_PUBLIC_KEY_PARAM);
  const pusher = pusherFrom(config.PUSHER_PARAM);
  return {
    verifyAccessToken: createAccessTokenVerifier(publicKey),
    authorize: async (socketId, channel) =>
      (await pusher.get())?.authorizeChannel(socketId, channel) ?? null,
  };
});
