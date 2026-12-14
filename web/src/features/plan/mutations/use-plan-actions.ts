import type { StripeRedirect } from '@answertrail/contracts';
import { useMutation } from '@tanstack/react-query';

import { buyPack, openPortal, startCheckout } from '../services/plan';

/** Pagar un plan, comprar el paquete o abrir el portal: la API da la página de Stripe y se va a ella. */
export function usePlanActions() {
  const go = ({ url }: StripeRedirect) => window.location.assign(url);
  return {
    checkout: useMutation({ mutationFn: startCheckout, onSuccess: go }),
    pack: useMutation({ mutationFn: buyPack, onSuccess: go }),
    portal: useMutation({ mutationFn: openPortal, onSuccess: go }),
  };
}
