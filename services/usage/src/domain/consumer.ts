// El consumer de usage: lleva las cuentas de cada empresa. A un QuestionnaireSubmitted le contesta
// con QuotaReserved o QuotaRejected (y QuotaWarning al cruzar el 80 %); el resto de eventos solo
// apunta: tokens, documentos, el plan y los créditos. Devuelve lo que hay que publicar: el handler
// lo publica después de escribir, y un reintento vuelve a publicar lo mismo.
import type { OutgoingEvent, ReceivedEvent } from '@answertrail/contracts';

import { reserveQuota } from './reserve';
import type { UsageDeps } from './types';

export type UsageEvent =
  | ReceivedEvent<'QuestionnaireSubmitted'>
  | ReceivedEvent<'QuestionAnswered'>
  | ReceivedEvent<'DocumentIndexed'>
  | ReceivedEvent<'DocumentDeleted'>
  | ReceivedEvent<'PlanChanged'>
  | ReceivedEvent<'CreditsPurchased'>;

/** El mes natural (UTC) de una fecha: "2026-12". */
export const monthOf = (iso: string) => iso.slice(0, 7);

export async function handleUsageEvent(
  event: UsageEvent,
  deps: UsageDeps,
  delivery: { lastAttempt?: boolean } = {},
): Promise<{ outcome: string; publish: OutgoingEvent[] }> {
  const { companyId } = event;
  switch (event.type) {
    case 'QuestionnaireSubmitted': {
      const { questionnaireId, questions } = event.data;
      // La respuesta sigue la saga: mismo actor y mismo correlationId que el cuestionario.
      const envelope = {
        companyId,
        actorId: event.actorId,
        correlationId: event.correlationId,
      };
      let reserved: Awaited<ReturnType<typeof reserveQuota>>;
      try {
        reserved = await reserveQuota(
          { companyId, questionnaireId, questions, month: monthOf(event.occurredAt) },
          deps,
        );
      } catch (error) {
        if (!delivery.lastAttempt) throw error;
        // El último intento no deja el cuestionario esperando: queda "sin cupo" y se puede
        // reintentar (no se apuntó nada, así que la próxima vez se reserva de cero).
        const data = { questionnaireId, questions, available: 0 };
        return { outcome: 'gave-up', publish: [{ ...envelope, type: 'QuotaRejected', data }] };
      }
      const { outcome, warning } = reserved;
      const publish: OutgoingEvent[] = [
        outcome.status === 'reserved'
          ? { ...envelope, type: 'QuotaReserved', data: { questionnaireId, questions } }
          : {
              ...envelope,
              type: 'QuotaRejected',
              data: { questionnaireId, questions, available: outcome.available },
            },
      ];
      if (warning) publish.push({ ...envelope, type: 'QuotaWarning', data: warning });
      return { outcome: outcome.status, publish };
    }
    case 'QuestionAnswered':
      await deps.addTokens(companyId, monthOf(event.occurredAt), event.data.tokens);
      return { outcome: 'tokens', publish: [] };
    case 'DocumentIndexed':
      await deps.addDocument(companyId, event.data.documentId);
      return { outcome: 'document-added', publish: [] };
    case 'DocumentDeleted':
      await deps.removeDocument(companyId, event.data.documentId);
      return { outcome: 'document-removed', publish: [] };
    case 'PlanChanged': {
      const applied = await deps.applyPlan(companyId, event.data, event.occurredAt);
      return { outcome: applied ? 'plan' : 'stale', publish: [] };
    }
    case 'CreditsPurchased': {
      const added = await deps.addCredits(companyId, event.eventId, event.data.credits);
      return { outcome: added ? 'credits' : 'duplicate', publish: [] };
    }
  }
}
