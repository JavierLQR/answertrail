import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type PusherLike, watchChannel } from './subscription';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Un pusher-js de mentira: apunta las suscripciones y deja disparar los eventos del canal. */
function fakePusher() {
  const handlers = new Map<string, (data: unknown) => void>();
  const subscribed: string[] = [];
  const pusher: PusherLike = {
    subscribe: (name) => {
      subscribed.push(name);
      return { bind: (event, handler) => void handlers.set(event, handler) };
    },
    unsubscribe: vi.fn(),
  };
  const emit = (event: string, data?: unknown) => handlers.get(event)?.(data);
  return { pusher, subscribed, emit };
}

describe('watchChannel', () => {
  it('cada vez que la suscripción queda hecha (también al reconectar), pide el estado', () => {
    const { pusher, emit } = fakePusher();
    const onSynced = vi.fn();
    watchChannel(pusher, 'private-company-acme', { onMessage: vi.fn(), onSynced });

    emit('pusher:subscription_succeeded');
    emit('pusher:subscription_succeeded');

    expect(onSynced).toHaveBeenCalledTimes(2);
  });

  it('los avisos llegan a onMessage', () => {
    const { pusher, emit } = fakePusher();
    const onMessage = vi.fn();
    watchChannel(pusher, 'private-company-acme', { onMessage, onSynced: vi.fn() });

    emit('update', { kind: 'document' });

    expect(onMessage).toHaveBeenCalledWith({ kind: 'document' });
  });

  it('si el permiso falla por un error pasajero (5xx o sin respuesta), lo reintenta en 5 s', () => {
    const { pusher, subscribed, emit } = fakePusher();
    watchChannel(pusher, 'private-company-acme', { onMessage: vi.fn(), onSynced: vi.fn() });

    emit('pusher:subscription_error', { type: 'AuthError', status: 503 });
    vi.advanceTimersByTime(5000);

    expect(subscribed).toEqual(['private-company-acme', 'private-company-acme']);
  });

  it('si el permiso se deniega (403), no insiste; y al cerrar, nada queda pendiente', () => {
    const { pusher, subscribed, emit } = fakePusher();
    const stop = watchChannel(pusher, 'private-company-acme', {
      onMessage: vi.fn(),
      onSynced: vi.fn(),
    });

    emit('pusher:subscription_error', { type: 'AuthError', status: 403 });
    vi.advanceTimersByTime(5000);
    expect(subscribed).toHaveLength(1);

    emit('pusher:subscription_error', { type: 'AuthError', status: 500 });
    stop();
    vi.advanceTimersByTime(5000);
    expect(subscribed).toHaveLength(1);
    expect(pusher.unsubscribe).toHaveBeenCalledWith('private-company-acme');
  });
});
