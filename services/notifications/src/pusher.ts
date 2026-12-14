// Pusher para notifications. Las claves van en un SecureString de SSM, como JSON
// { appId, key, secret, cluster } (y, para un Pusher local como soketi, host, port y useTLS). Sin
// claves (o si no se entienden) no hay Pusher: los avisos se descartan y el permiso de canal
// responde 503. Las claves se releen cada minuto, así un cambio en SSM llega sin reiniciar nada.
import { LIVE_EVENT, type LiveMessage } from '@answertrail/contracts';
import { forgetParameter, getParameter, logger } from '@answertrail/lambda';
import Pusher from 'pusher';
import { z } from 'zod';

const PusherKeys = z.object({
  appId: z.coerce.string().min(1),
  key: z.string().min(1),
  secret: z.string().min(1),
  cluster: z.string().min(1),
  host: z.string().optional(),
  port: z.coerce.string().optional(),
  useTLS: z.boolean().optional(),
});
type PusherKeys = z.infer<typeof PusherKeys>;

/** Lo que espera Pusher en cada petición: sin esto, un Pusher colgado retiene el lote entero. */
const REQUEST_TIMEOUT_MS = 5000;
/** Cuánto vale lo leído de SSM (también "no hay claves", para no preguntar con cada aviso). */
const KEYS_TTL_MS = 60_000;
/** Los caracteres que Pusher admite en el nombre de un canal. */
const VALID_CHANNEL = /^[A-Za-z0-9_\-=@,.;]+$/;

export function createPusher(keys: PusherKeys, timeout = REQUEST_TIMEOUT_MS): Pusher {
  const { appId, key, secret, cluster, host, port, useTLS } = keys;
  return host
    ? new Pusher({ appId, key, secret, host, port, useTLS: useTLS ?? true, timeout })
    : new Pusher({ appId, key, secret, cluster, useTLS: true, timeout });
}

/** Las claves del JSON de SSM; null si no se entienden (con un error en el log): como si no hubiera. */
export function readPusherKeys(text: string): PusherKeys | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  const parsed = PusherKeys.safeParse(json);
  if (parsed.success) return parsed.data;
  logger.error('Las claves de Pusher de SSM no se entienden: los avisos en vivo quedan apagados');
  return null;
}

/** Un valor que se pide una vez y vale `ttlMs`; `reset` obliga a pedirlo de nuevo. */
export function cachedFor<T>(ttlMs: number, load: () => Promise<T>, now = Date.now) {
  let value: Promise<T> | undefined;
  let loadedAt = 0;
  return {
    get(): Promise<T> {
      if (!value || now() - loadedAt > ttlMs) {
        loadedAt = now();
        value = load();
        value.catch(() => (value = undefined)); // un fallo no se queda guardado
      }
      return value;
    },
    reset() {
      value = undefined;
    },
  };
}

type PusherSource = { get(): Promise<Pusher | null>; reset(): void };

/** El cliente de Pusher con las claves de SSM, releídas cada minuto; null si no hay claves. */
export function pusherFrom(parameter: string): PusherSource {
  return cachedFor(KEYS_TTL_MS, async () => {
    forgetParameter(parameter);
    try {
      const keys = readPusherKeys(await getParameter(parameter, { decrypt: true }));
      return keys && createPusher(keys);
    } catch (error) {
      if (!(error instanceof Error && error.name === 'ParameterNotFound')) throw error;
      logger.warn('Pusher no está configurado: los avisos en vivo se descartan');
      return null;
    }
  });
}

/**
 * Manda un aviso: 'sent' o 'dropped'. Se descarta sin Pusher, con un canal que Pusher no admite, o si
 * Pusher lo rechaza (4xx: reintentar no lo arregla, y un aviso atrasado no sirve; con 401/403 las
 * claves se vuelven a leer). Un 5xx o un corte se reintenta una vez aquí mismo; si sigue, se relanza
 * y la cola lo reintenta (la web ignora los avisos que llegan tarde).
 */
export function createLiveSender(pusher: PusherSource, retryDelayMs = 500) {
  return async (channel: string, message: LiveMessage): Promise<'sent' | 'dropped'> => {
    if (!VALID_CHANNEL.test(channel)) {
      logger.error('Un canal que Pusher no admite: el aviso se descarta', { channel });
      return 'dropped';
    }
    const client = await pusher.get();
    if (!client) return 'dropped';
    for (let attempt = 1; ; attempt += 1) {
      try {
        await client.trigger(channel, LIVE_EVENT, message);
        return 'sent';
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status !== undefined && status >= 400 && status < 500) {
          if (status === 401 || status === 403) pusher.reset();
          logger.warn('Pusher rechazó el aviso: se descarta', { kind: message.kind, status });
          return 'dropped';
        }
        if (attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  };
}
