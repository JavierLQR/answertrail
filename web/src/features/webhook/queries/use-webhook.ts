import { useQuery } from '@tanstack/react-query';

import { getWebhook, listDeliveries } from '../services/webhook';

export const WEBHOOK_KEY = ['webhook'];
/** Cuelga de la del webhook: invalidar el webhook refresca también las entregas. */
const DELIVERIES_KEY = [...WEBHOOK_KEY, 'deliveries'];

/** La suscripción de la empresa (null si no tiene). */
export function useWebhook() {
  return useQuery({ queryKey: WEBHOOK_KEY, queryFn: getWebhook });
}

/** Las últimas 50 entregas, la más nueva primero. */
export function useDeliveries() {
  return useQuery({ queryKey: DELIVERIES_KEY, queryFn: listDeliveries });
}
