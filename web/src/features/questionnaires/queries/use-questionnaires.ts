import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { getQuestionnaire, listQuestionnaires } from '../services/questionnaires';

/** La lista y cada cuestionario cuelgan de esta clave: invalidarla refresca todo. */
export const QUESTIONNAIRES_KEY = ['questionnaires'];

/** Los cuestionarios de la empresa, de 25 en 25 ("Cargar más" pide la página siguiente). */
export function useQuestionnaires() {
  return useInfiniteQuery({
    queryKey: QUESTIONNAIRES_KEY,
    queryFn: ({ pageParam }) => listQuestionnaires(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Un cuestionario con todas sus preguntas. */
export function useQuestionnaire(id: string) {
  return useQuery({
    queryKey: [...QUESTIONNAIRES_KEY, id],
    queryFn: () => getQuestionnaire(id),
    enabled: id !== '',
  });
}
