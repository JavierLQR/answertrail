import type { QuestionnaireDetail } from '@answertrail/contracts';
import { replaceEqualDeep, useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { keepQuestionnaireAhead, keepQuestionnairesAhead } from '@/lib/monotonic';
import { QUESTIONNAIRES_KEY, questionnaireKey } from '@/lib/query-keys';

import { getQuestionnaire, listQuestionnaires } from '../services/questionnaires';

/** Los cuestionarios de la empresa, de 25 en 25 ("Cargar más" pide la página siguiente). */
export function useQuestionnaires() {
  return useInfiniteQuery({
    queryKey: QUESTIONNAIRES_KEY,
    queryFn: ({ pageParam }) => listQuestionnaires(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Un GET más viejo que los avisos en vivo no hace retroceder ningún cuestionario.
    structuralSharing: (old, fresh) =>
      replaceEqualDeep(
        old,
        keepQuestionnairesAhead(old, fresh as Parameters<typeof keepQuestionnairesAhead>[1]),
      ),
  });
}

/** Un cuestionario con todas sus preguntas. */
export function useQuestionnaire(id: string) {
  return useQuery({
    queryKey: questionnaireKey(id),
    queryFn: () => getQuestionnaire(id),
    enabled: id !== '',
    // Ni las preguntas ni el estado retroceden por un GET más viejo que los avisos en vivo.
    structuralSharing: (old, fresh) =>
      replaceEqualDeep(old, keepQuestionnaireAhead(old, fresh as QuestionnaireDetail)),
  });
}
