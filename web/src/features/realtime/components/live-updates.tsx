'use client';

import { companyChannel, RealtimeAuth } from '@answertrail/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Pusher from 'pusher-js';
import { useEffect } from 'react';

import { api } from '@/lib/api';
import { DOCUMENTS_KEY, QUESTIONNAIRES_KEY } from '@/lib/query-keys';

import { handleLiveData } from '../services/apply-live-message';
import { createRefetcher } from '../services/refetch';
import { watchChannel } from '../services/subscription';

const KEY = process.env.NEXT_PUBLIC_PUSHER_KEY;
const CLUSTER = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;
// Un Pusher local (soketi), para probar sin cuenta; con el de verdad van vacíos.
const HOST = process.env.NEXT_PUBLIC_PUSHER_HOST;
const PORT = Number(process.env.NEXT_PUBLIC_PUSHER_PORT ?? 6001);

/**
 * Escucha el canal de la empresa y pone la caché al día con cada aviso. Sin claves de Pusher no hace
 * nada, y las páginas siguen con su botón "Actualizar".
 */
export function LiveUpdates({ companyId }: { companyId: string }) {
  const client = useQueryClient();

  useEffect(() => {
    if (!KEY || !CLUSTER) return;
    const refetcher = createRefetcher(client, 3000);
    const pusher = new Pusher(KEY, {
      cluster: CLUSTER,
      ...(HOST && { wsHost: HOST, wsPort: PORT, forceTLS: false, enabledTransports: ['ws'] }),
      channelAuthorization: {
        // El permiso lo firma la API (POST /realtime/auth) con la cookie de la sesión.
        customHandler: ({ socketId, channelName }, callback) => {
          api('/realtime/auth', {
            method: 'POST',
            body: { socketId, channelName },
            schema: RealtimeAuth,
          }).then(
            (auth) => callback(null, auth),
            (error: Error) => callback(error, null),
          );
        },
      },
    });
    // Suscrito (también tras reconectar): lo de mientras tanto llega con los GET.
    const stop = watchChannel(pusher, companyChannel(companyId), {
      onMessage: (data) => refetcher.schedule(handleLiveData(client, data)),
      onSynced: () => {
        void client.invalidateQueries({ queryKey: DOCUMENTS_KEY });
        void client.invalidateQueries({ queryKey: QUESTIONNAIRES_KEY });
      },
    });

    return () => {
      stop();
      refetcher.cancel();
      pusher.disconnect();
    };
  }, [client, companyId]);

  return null;
}
