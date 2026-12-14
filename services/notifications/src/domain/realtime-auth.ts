// El permiso de los avisos en vivo: pusher-js lo pide al suscribirse al canal de la empresa, y solo
// se firma ese, el de la empresa de la sesión. El de otra empresa no se firma nunca.
import type { Principal } from '@answertrail/auth';
import { companyChannel, type RealtimeAuth, type RealtimeAuthBody } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

export interface RealtimeDeps {
  /** La firma de Pusher para ese socket y ese canal, o null si Pusher no está configurado. */
  authorize(socketId: string, channel: string): Promise<RealtimeAuth | null>;
}

export async function authorizeChannel(
  user: Principal,
  body: RealtimeAuthBody,
  deps: RealtimeDeps,
): Promise<RealtimeAuth> {
  if (body.channelName !== companyChannel(user.companyId)) {
    throw new HttpError(403, 'forbidden-channel', 'Solo puedes escuchar el canal de tu empresa');
  }
  const auth = await deps.authorize(body.socketId, body.channelName);
  if (!auth) {
    throw new HttpError(503, 'realtime-not-configured', 'Los avisos en vivo no están configurados');
  }
  return { auth: auth.auth };
}
