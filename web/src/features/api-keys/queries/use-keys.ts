import { useQuery } from '@tanstack/react-query';

import { listKeys } from '../services/keys';

export const KEYS_KEY = ['api-keys'];

/** Las llaves de API de la empresa (sin sus secretos). */
export function useKeys() {
  return useQuery({ queryKey: KEYS_KEY, queryFn: listKeys });
}
