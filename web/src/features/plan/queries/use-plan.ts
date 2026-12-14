import { useQuery } from '@tanstack/react-query';

import { USAGE_KEY } from '@/lib/query-keys';

import { getBilling, getUsage } from '../services/plan';

const BILLING_KEY = ['billing'];

/** El plan, sus límites y lo usado este mes (lo refresca también el aviso del 80 %). */
export function useUsage() {
  return useQuery({ queryKey: USAGE_KEY, queryFn: getUsage });
}

/** La suscripción de Stripe (y si los cobros están configurados). */
export function useBilling() {
  return useQuery({ queryKey: BILLING_KEY, queryFn: getBilling });
}
