import { useQuery } from '@tanstack/react-query';

import { getMe } from '../services/auth';

/**
 * Quién soy. Sin reintentos: un 401 ya pasó por el refresco de lib/api y significa "sin sesión".
 * Vale 1 hora: quién eres casi nunca cambia, así que volver a la pestaña no pregunta otra vez. El
 * login vacía la caché y el logout lo borra, así que nunca se ve el de otra cuenta.
 */
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: getMe, retry: false, staleTime: 60 * 60_000 });
}
