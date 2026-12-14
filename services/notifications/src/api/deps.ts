// El punto donde se junta todo: la configuración, la clave pública de las sesiones, Pusher, las
// suscripciones de webhook en SSM y el registro de entregas.
import { randomBytes } from 'node:crypto';
import { createAccessTokenVerifier, type Verify } from '@answertrail/auth';
import { publish } from '@answertrail/contracts/bus';
import { awsClientConfig, getParameter, lazy, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { ApiConfig } from '../config';
import type { RealtimeDeps } from '../domain/realtime-auth';
import type { SenderDeps } from '../domain/sender';
import type { WebhookDeps } from '../domain/webhook';
import { pusherFrom } from '../pusher';
import { createDeliveriesStore } from '../store/deliveries-store';
import { createSubscriptions } from '../store/subscriptions';

type ApiDeps = RealtimeDeps &
  WebhookDeps &
  Pick<SenderDeps, 'listDeliveries'> & { verifyAccessToken: Verify };

/** Todo lo que necesita la API, construido una sola vez por contenedor (si falla, se reintenta). */
export const getDeps = lazy(async (): Promise<ApiDeps> => {
  const config = loadConfig(ApiConfig);
  const publicKey = await getParameter(config.JWT_PUBLIC_KEY_PARAM);
  const pusher = pusherFrom(config.PUSHER_PARAM);
  const bus = {
    eventBridge: new EventBridgeClient(awsClientConfig()),
    busName: config.EVENT_BUS_NAME,
    source: 'answertrail.notifications',
  };
  return {
    // De mejor esfuerzo: el cambio del webhook ya está hecho; un fallo del bus se apunta y ya.
    publish: async (event) => {
      try {
        await publish(bus, event);
      } catch (error) {
        logger.error('No se pudo publicar un evento del historial', { type: event.type, error });
      }
    },
    verifyAccessToken: createAccessTokenVerifier(publicKey),
    authorize: async (socketId, channel) =>
      (await pusher.get())?.authorizeChannel(socketId, channel) ?? null,
    ...createSubscriptions(new SSMClient(awsClientConfig()), config.WEBHOOKS_PARAM_PREFIX),
    listDeliveries: createDeliveriesStore(
      DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
      config.TABLE_NAME,
    ).listDeliveries,
    newSecret: () => `whsec_${randomBytes(24).toString('base64')}`,
    now: () => new Date(),
    allowLocal: config.ALLOW_LOCAL_WEBHOOKS,
  };
});
