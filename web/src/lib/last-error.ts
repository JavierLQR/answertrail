/**
 * El error de la última acción que se intentó en una página (TanStack Query da `submittedAt` a
 * cada mutación): un error de antes no sigue en pantalla cuando la acción siguiente salió bien.
 */
export function lastError(actions: { submittedAt: number; error: Error | null }[]): Error | null {
  const last = actions.reduce((latest, action) =>
    action.submittedAt > latest.submittedAt ? action : latest,
  );
  return last.error;
}
