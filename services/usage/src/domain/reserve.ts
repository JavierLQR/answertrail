// La reserva del cupo (la saga de la fase 3): un cuestionario se responde entero o no se responde.
// Primero se gasta el cupo del mes y después los créditos del paquete; si no llega, se rechaza sin
// tocar nada. Es idempotente por cuestionario: un evento repetido no reserva dos veces.
import type { UsageDeps } from './types';

/** El aviso de "has usado el 80 %". */
const WARNING_RATIO = 0.8;
/** Intentos si otra reserva a la vez cambia el cupo entre leerlo y escribir. */
const ATTEMPTS = 5;

export type ReserveOutcome =
  | { status: 'reserved'; questions: number }
  | { status: 'rejected'; questions: number; available: number };

export async function reserveQuota(
  input: { companyId: string; questionnaireId: string; questions: number; month: string },
  deps: UsageDeps,
): Promise<{ outcome: ReserveOutcome; warning?: { used: number; limit: number } }> {
  const { companyId, questionnaireId, questions, month } = input;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const existing = await deps.getReservation(companyId, questionnaireId);
    if (existing?.status === 'RESERVED') {
      return { outcome: { status: 'reserved', questions: existing.questions } };
    }
    const [account, usage] = await Promise.all([
      deps.getAccount(companyId),
      deps.getMonth(companyId, month),
    ]);
    const limit = account.limits.questionsPerMonth;
    const leftInMonth = Math.max(0, limit - usage.questionsUsed);
    const fromMonth = Math.min(questions, leftInMonth);
    const fromCredits = questions - fromMonth;
    if (fromCredits > account.credits) {
      const available = leftInMonth + account.credits;
      const rejection = { companyId, questionnaireId, month, questions, available };
      if (await deps.recordRejection(rejection)) {
        return { outcome: { status: 'rejected', questions, available } };
      }
      continue; // otra entrega lo reservó a la vez: la siguiente vuelta lo lee reservado
    }
    const committed = await deps.commitReservation({
      companyId,
      questionnaireId,
      month,
      questions,
      fromMonth,
      fromCredits,
      monthLimit: limit,
    });
    if (committed) {
      // El aviso mira el mes como queda (otra reserva a la vez también cuenta), una vez al mes.
      const used = await deps.markWarned(companyId, month, limit * WARNING_RATIO);
      const warning = used === null ? undefined : { used, limit };
      return { outcome: { status: 'reserved', questions }, warning };
    }
    // Otra reserva cambió el cupo entre leerlo y escribir: se vuelve a mirar.
  }
  throw new Error('No se pudo reservar el cupo: demasiadas reservas a la vez');
}
