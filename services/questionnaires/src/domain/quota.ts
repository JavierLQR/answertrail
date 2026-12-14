// El consumer `quota` (la saga de la fase 3): usage contesta si hay cupo. Con QuotaReserved, el
// cuestionario empieza (ANSWERING) y sus preguntas salen a responderse (HELD → PENDING: el relay
// publica cada QuestionReceived); con QuotaRejected, queda "sin cupo" (NO_QUOTA). Repetirlo no
// cambia nada más, y un id de otra empresa no toca nada.
import type { ReceivedEvent } from '@answertrail/contracts';

import type { QuotaDeps } from './types';

export async function handleQuota(
  event: ReceivedEvent<'QuotaReserved'> | ReceivedEvent<'QuotaRejected'>,
  deps: QuotaDeps,
): Promise<'released' | 'blocked' | 'skipped'> {
  const ref = { companyId: event.companyId, questionnaireId: event.data.questionnaireId };
  if (event.type === 'QuotaRejected') {
    const blocked = await deps.blockQuestionnaire(ref, event.data.available);
    return blocked ? 'blocked' : 'skipped';
  }
  const header = await deps.getQuestionnaire(ref, { consistent: true });
  if (!header) return 'skipped';
  // Primero la cabecera: una respuesta solo se guarda si el cuestionario se está respondiendo.
  if (header.status === 'SUBMITTED' && !(await deps.startAnswering(ref))) {
    // Entre leerla y empezar cambió (un rechazo de antes la dejó sin cupo): solo se sigue si ya
    // se está respondiendo. Reintentar volverá a pedir la reserva, que usage ya tiene.
    const now = await deps.getQuestionnaire(ref, { consistent: true });
    if (now?.status !== 'ANSWERING') return 'skipped';
  } else if (header.status !== 'SUBMITTED' && header.status !== 'ANSWERING') {
    return 'skipped';
  }
  // Si una vez anterior se quedó a medias, aquí se terminan de soltar.
  await deps.releaseQuestions(ref);
  return 'released';
}
