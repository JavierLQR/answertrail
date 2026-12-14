import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError, UnauthorizedError } from '../lib/api';

/**
 * La caché de datos de la web. Cualquier consulta o acción que acabe en 401 (lib/api ya intentó
 * renovar la sesión) llama a `onSignedOut`: así la web manda al login desde un solo sitio.
 */
export function createQueryClient(onSignedOut: () => void): QueryClient {
  const onError = (error: Error) => {
    if (error instanceof UnauthorizedError) onSignedOut();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Un 4xx de la API no cambia por repetirlo (y un 401 ya pasó por el refresco); la red, sí.
        retry: (failureCount, error) =>
          failureCount < 2 && !(error instanceof ApiError && error.status < 500),
      },
    },
  });
}
