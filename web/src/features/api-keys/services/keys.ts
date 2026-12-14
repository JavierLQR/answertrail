// Las llamadas de "Llaves de API" a la API, validando con los contratos.
import { ApiKeyList, CreatedApiKey, CreateKeyBody } from '@answertrail/contracts';

import { api } from '@/lib/api';

export const listKeys = (): Promise<ApiKeyList> => api('/keys', { schema: ApiKeyList });

export const createKey = (name: string): Promise<CreatedApiKey> =>
  api('/keys', { method: 'POST', body: CreateKeyBody.parse({ name }), schema: CreatedApiKey });

export const deleteKey = (keyId: string): Promise<void> =>
  api(`/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });

/** El texto para la persona de cada error de "Llaves de API". */
export const KEY_ERRORS: Record<string, string> = {
  'key-not-found': 'Esa llave ya no existe.',
  'invalid-body': 'El nombre tiene que tener entre 1 y 60 caracteres.',
};
