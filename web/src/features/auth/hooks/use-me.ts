import { useQuery } from '@tanstack/react-query';

import { getMe } from '../services/auth';

/** Quién soy. Sin reintentos: un 401 ya pasó por el refresco de lib/api y significa "sin sesión". */
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: getMe, retry: false });
}
