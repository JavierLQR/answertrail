import type { WebhookResponse, WebhookSaved } from '@answertrail/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { WEBHOOK_KEY } from '../queries/use-webhook';
import { deleteWebhook, rotateSecret, saveWebhook } from '../services/webhook';

/** Guardar la URL, rotar el secreto y quitar el webhook. La respuesta ya trae cómo queda. */
export function useWebhookActions() {
  const queryClient = useQueryClient();
  const show = (saved: WebhookSaved) =>
    queryClient.setQueryData<WebhookResponse>(WEBHOOK_KEY, { webhook: saved.webhook });
  const onSettled = () => queryClient.invalidateQueries({ queryKey: WEBHOOK_KEY });
  return {
    save: useMutation({
      mutationFn: (url: string) => saveWebhook(url),
      onSuccess: show,
      onSettled,
    }),
    rotate: useMutation({ mutationFn: rotateSecret, onSuccess: show, onSettled }),
    remove: useMutation({ mutationFn: deleteWebhook, onSettled }),
  };
}
