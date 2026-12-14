// Ayudas para las tablas de DynamoDB que se repetían en cada servicio.

/** Que falle la condición de una escritura no es un error: el ítem no estaba como se esperaba. */
export const isConditionFailure = (error: unknown) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException';

/** Hace la escritura condicionada: true si se hizo, false si su condición no se cumplía. */
export async function ifConditionHolds(write: Promise<unknown>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

/** Las listas van de 25 en 25. Se piden 26 a la tabla para saber si hay otra página. */
export const PAGE_SIZE = 25;

/** La página y su cursor (el id del último), a partir de los PAGE_SIZE + 1 ítems pedidos. */
export function toPage<T>(
  items: T[],
  idOf: (item: T) => string,
): { items: T[]; nextCursor: string | null } {
  const page = items.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return { items: page, nextCursor: items.length > PAGE_SIZE && last ? idOf(last) : null };
}

/**
 * Reintenta una transacción que DynamoDB canceló solo por chocar con otra a la vez
 * (TransactionConflict), como mucho `tries` veces. Si falló una condición, el error sale tal cual:
 * eso no lo arregla repetir.
 */
export async function retryOnConflict<T>(
  attempt: () => Promise<T>,
  delayMs = 50,
  tries = 3,
): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await attempt();
    } catch (error) {
      const reasons =
        (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
      const onlyConflict =
        error instanceof Error &&
        error.name === 'TransactionCanceledException' &&
        reasons.some((reason) => reason.Code === 'TransactionConflict') &&
        !reasons.some((reason) => reason.Code === 'ConditionalCheckFailed');
      if (!onlyConflict || n >= tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * n));
    }
  }
}
