import { useMutation, useQueryClient } from '@tanstack/react-query';

import { KEYS_KEY } from '../queries/use-keys';
import { createKey, deleteKey } from '../services/keys';

/** Crear y borrar llaves: después, la lista se vuelve a pedir. */
export function useKeyActions() {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: KEYS_KEY });
  return {
    create: useMutation({ mutationFn: (name: string) => createKey(name), onSettled }),
    remove: useMutation({ mutationFn: (keyId: string) => deleteKey(keyId), onSettled }),
  };
}
