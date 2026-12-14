// Las suscripciones de webhook en SSM: un SecureString por empresa (<prefijo><companyId>), cifrado
// con KMS; un permiso de IAM por ruta limita quién lo lee. Sin caché: un cambio vale al momento.
import { parseJson } from '@answertrail/contracts';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  ParameterAlreadyExists,
  ParameterNotFound,
  PutParameterCommand,
  type SSMClient,
} from '@aws-sdk/client-ssm';

import { Subscription } from '../domain/webhook';

export function createSubscriptions(ssm: SSMClient, prefix: string) {
  const name = (companyId: string) => `${prefix}${companyId}`;
  return {
    async getSubscription(companyId: string): Promise<Subscription | undefined> {
      try {
        const { Parameter } = await ssm.send(
          new GetParameterCommand({ Name: name(companyId), WithDecryption: true }),
        );
        return parseJson(Subscription, Parameter?.Value ?? '');
      } catch (error) {
        if (error instanceof ParameterNotFound) return undefined;
        throw error;
      }
    },

    /** La crea sin pisar ninguna: false si ya había una (otra petición la creó antes). */
    async createSubscription(companyId: string, subscription: Subscription): Promise<boolean> {
      try {
        await ssm.send(
          new PutParameterCommand({
            Name: name(companyId),
            Value: JSON.stringify(subscription),
            Type: 'SecureString',
            Overwrite: false,
          }),
        );
        return true;
      } catch (error) {
        if (error instanceof ParameterAlreadyExists) return false;
        throw error;
      }
    },

    async saveSubscription(companyId: string, subscription: Subscription): Promise<void> {
      await ssm.send(
        new PutParameterCommand({
          Name: name(companyId),
          Value: JSON.stringify(subscription),
          Type: 'SecureString',
          Overwrite: true,
        }),
      );
    },

    /** false si no había ninguna que borrar (otra petición la borró antes). */
    async deleteSubscription(companyId: string): Promise<boolean> {
      try {
        await ssm.send(new DeleteParameterCommand({ Name: name(companyId) }));
        return true;
      } catch (error) {
        if (error instanceof ParameterNotFound) return false;
        throw error;
      }
    },
  };
}
