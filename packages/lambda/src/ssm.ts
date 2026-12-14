import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

import { awsClientConfig } from './aws';

const ssm = new SSMClient(awsClientConfig());

// Cada contenedor de Lambda lee cada parámetro una sola vez: se guarda la promesa por nombre.
const cache = new Map<string, Promise<string>>();

/** Lee un parámetro de SSM (descifrado si `decrypt`), una sola vez por contenedor. */
export function getParameter(name: string, options: { decrypt?: boolean } = {}): Promise<string> {
  let value = cache.get(name);
  if (!value) {
    value = ssm
      .send(new GetParameterCommand({ Name: name, WithDecryption: options.decrypt }))
      .then(({ Parameter }) => {
        if (!Parameter?.Value) throw new Error(`El parámetro ${name} está vacío`);
        return Parameter.Value;
      });
    // Un fallo no se queda guardado: la siguiente llamada lo vuelve a intentar.
    value.catch(() => cache.delete(name));
    cache.set(name, value);
  }
  return value;
}

/** Olvida un parámetro leído: la siguiente lectura vuelve a SSM (para claves que pueden cambiar). */
export function forgetParameter(name: string): void {
  cache.delete(name);
}
