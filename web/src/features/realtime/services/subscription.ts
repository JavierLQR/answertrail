import { LIVE_EVENT } from '@answertrail/contracts';

/** Lo que se usa de pusher-js (así se prueba con uno de mentira). */
export type PusherLike = {
  subscribe(name: string): { bind(event: string, handler: (data: unknown) => void): unknown };
  unsubscribe(name: string): void;
};

const RETRY_MS = 5000;

/**
 * Se suscribe al canal y lo mantiene. Cada vez que la suscripción queda hecha (la primera y tras cada
 * reconexión, cuando ya puede llegar todo) llama a `onSynced`, para pedir el estado: lo que pasó antes
 * de estar suscrito llega con el GET. Si el permiso falla por algo pasajero (5xx, la red), lo reintenta
 * a los 5 s; pusher-js no lo haría hasta la siguiente reconexión. Devuelve cómo pararlo.
 */
export function watchChannel(
  pusher: PusherLike,
  channelName: string,
  handlers: { onMessage(data: unknown): void; onSynced(): void },
  retryMs = RETRY_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscribe = () => {
    const channel = pusher.subscribe(channelName);
    channel.bind(LIVE_EVENT, handlers.onMessage);
    channel.bind('pusher:subscription_succeeded', () => handlers.onSynced());
    channel.bind('pusher:subscription_error', (error) => {
      const status = (error as { status?: number } | undefined)?.status;
      if (status !== undefined && status < 500) return; // denegado: insistir no lo arregla
      clearTimeout(timer);
      timer = setTimeout(() => {
        pusher.unsubscribe(channelName);
        subscribe();
      }, retryMs);
    });
  };
  subscribe();
  return () => {
    clearTimeout(timer);
    pusher.unsubscribe(channelName);
  };
}
