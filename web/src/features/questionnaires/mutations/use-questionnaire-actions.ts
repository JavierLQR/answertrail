import type { QuestionnaireDetail, QuestionnaireView } from '@answertrail/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/lib/api';
import { QUESTIONNAIRES_KEY, questionnaireKey } from '@/lib/query-keys';

import { applyReviewed } from '../services/review';
import {
  approveQuestionnaire,
  exportQuestionnaire,
  retryQuestionnaire,
  reviewQuestion,
} from '../services/questionnaires';

/**
 * Corregir o aceptar una pregunta: la caché se pone al día con lo que guardó la API. Si otra persona
 * la cambió mientras tanto (409), se trae su versión, y lo escrito sigue en el editor.
 */
export function useReviewQuestion(questionnaireId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      questionId,
      answer,
      basedOn,
    }: {
      questionId: string;
      answer: string;
      basedOn: string | null;
    }) => reviewQuestion(questionnaireId, questionId, answer, basedOn),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        return client.invalidateQueries({
          queryKey: questionnaireKey(questionnaireId),
          exact: true,
        });
      }
    },
    onSuccess: (question) => {
      client.setQueryData<QuestionnaireDetail>(
        questionnaireKey(questionnaireId),
        (detail) => detail && applyReviewed(detail, question),
      );
      return client.invalidateQueries({ queryKey: QUESTIONNAIRES_KEY, exact: true });
    },
  });
}

/** Una acción que devuelve cómo queda el cuestionario: la caché se pone al día con ella. */
function useQuestionnaireUpdate(
  questionnaireId: string,
  action: (id: string) => Promise<QuestionnaireView>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => action(questionnaireId),
    onSuccess: (questionnaire) => {
      client.setQueryData<QuestionnaireDetail>(
        questionnaireKey(questionnaireId),
        (detail) => detail && { ...detail, questionnaire },
      );
      return client.invalidateQueries({ queryKey: QUESTIONNAIRES_KEY, exact: true });
    },
  });
}

export const useApproveQuestionnaire = (questionnaireId: string) =>
  useQuestionnaireUpdate(questionnaireId, approveQuestionnaire);

/** Reintentar uno "sin cupo": vuelve a esperar cupo. */
export const useRetryQuestionnaire = (questionnaireId: string) =>
  useQuestionnaireUpdate(questionnaireId, retryQuestionnaire);

/** Descargar el Excel: la API lo arma y da una URL; el navegador la abre y lo guarda. */
export function useExportQuestionnaire(questionnaireId: string) {
  return useMutation({
    mutationFn: () => exportQuestionnaire(questionnaireId),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}
