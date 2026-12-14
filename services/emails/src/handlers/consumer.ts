// La Lambda `consumer` de emails: su cola le trae los eventos del equipo (accounts), los
// cuestionarios listos y los avisos del plan (billing y usage); guarda los contactos y envía los
// correos por Brevo.
import { onEvent } from '@answertrail/contracts/bus';
import {
  awsClientConfig,
  forgetParameter,
  getParameter,
  loadConfig,
  logger,
} from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { createBrevoSender } from '../brevo';
import { readBrevoKeys, withKeyRefresh } from '../brevo-keys';
import { ConsumerConfig } from '../config';
import { type EmailsEvent, handleEvent } from '../domain/consumer';
import type { EmailsDeps } from '../domain/types';
import { signUnsubscribe } from '../domain/unsubscribe';
import { createEmailsStore } from '../store/emails-store';

const config = loadConfig(ConsumerConfig);

// Las claves de Brevo y el secreto de las bajas solo se leen al enviar (y el secreto, solo para
// los opcionales): guardar un contacto no toca SSM. getParameter los guarda en caché.
const deps: EmailsDeps = {
  ...createEmailsStore(
    DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig())),
    config.TABLE_NAME,
  ),
  send: withKeyRefresh(
    () => readBrevoKeys(config.BREVO_PARAM),
    () => forgetParameter(config.BREVO_PARAM),
    (keys) =>
      createBrevoSender({
        apiKey: keys?.apiKey ?? null,
        senderEmail: keys?.senderEmail ?? 'avisos@answertrail.dev',
        sandbox: config.BREVO_SANDBOX,
      }),
  ),
  unsubscribeUrl: async (companyId, userId) => {
    const secret = await getParameter(config.UNSUBSCRIBE_SECRET_PARAM, { decrypt: true });
    return `${config.UNSUBSCRIBE_URL}?token=${signUnsubscribe(companyId, userId, secret)}`;
  },
  webUrl: config.WEB_URL,
  now: () => new Date(),
};

async function handle(event: EmailsEvent, delivery: Parameters<typeof handleEvent>[1]) {
  const outcome = await handleEvent(event, delivery, deps);
  // Nunca se registran el contenido ni el destinatario: qué evento y qué pasó.
  const about = {
    type: event.type,
    eventId: event.eventId,
    correlationId: event.correlationId,
    outcome,
  };
  // Un correo que Brevo rechazó (una clave revocada, un remitente sin verificar) no pasa callado.
  if (outcome === 'FAILED') logger.warn('Correo rechazado por Brevo', about);
  else logger.info('Evento atendido', about);
}

export const handler = onEvent(
  {
    UserInvited: handle,
    UserJoined: handle,
    UserRemoved: handle,
    QuestionnaireReady: handle,
    TrialWillEnd: handle,
    PaymentFailed: handle,
    QuotaWarning: handle,
  },
  { sqs: new SQSClient(awsClientConfig()), queueUrl: config.QUEUE_URL, dlqUrl: config.DLQ_URL },
);
