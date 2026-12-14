// La Lambda `sender`: su cola le trae los cuestionarios aprobados, y avisa al webhook de su empresa.
import { onEvent } from '@answertrail/contracts/bus';
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { SenderConfig } from '../config';
import { addressAllowed } from '../domain/addresses';
import { type SenderDeps, sendWebhook, WebhookNotDelivered } from '../domain/sender';
import { createDeliveriesStore } from '../store/deliveries-store';
import { createSubscriptions } from '../store/subscriptions';
import { postWebhook } from '../webhook-client';

/** Un receptor que no contesta en este tiempo cuenta como fallo. */
const TIMEOUT_MS = 5000;

const config = loadConfig(SenderConfig);
const deps: SenderDeps = {
  ...createSubscriptions(new SSMClient(awsClientConfig()), config.WEBHOOKS_PARAM_PREFIX),
  ...createDeliveriesStore(
    DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
    config.TABLE_NAME,
  ),
  post: (url, headers, body) =>
    postWebhook(url, headers, body, {
      timeoutMs: TIMEOUT_MS,
      allowAddress: (address) =>
        addressAllowed(new URL(url).hostname, address, config.ALLOW_LOCAL_WEBHOOKS),
    }),
  now: () => new Date(),
};

export const handler = onEvent(
  {
    QuestionnaireApproved: async (event, delivery) => {
      // Nunca se registran el secreto ni la firma: qué aviso, qué intento y qué pasó.
      const about = {
        type: event.type,
        eventId: event.eventId,
        correlationId: event.correlationId,
        attempt: delivery.receiveCount,
      };
      try {
        const outcome = await sendWebhook(event, delivery, deps);
        logger.info(
          outcome === 'delivered' ? 'Webhook entregado' : 'Sin webhook: aviso atendido sin enviar',
          about,
        );
      } catch (error) {
        if (error instanceof WebhookNotDelivered) {
          logger.warn(
            error.retryInSeconds > 0
              ? 'Webhook sin entregar: se reintentará'
              : 'Webhook sin entregar: agotó sus intentos y va a la DLQ',
            { ...about, ...error.result, retryInSeconds: error.retryInSeconds },
          );
        }
        throw error;
      }
    },
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
