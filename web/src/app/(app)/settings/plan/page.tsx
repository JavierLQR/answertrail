'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import { PlanPage } from '@/features/plan/components/plan-page';

// Stripe vuelve a /settings/plan?checkout=done (o ?pack=done): la página lo dice y deja actualizar.
export default function Page() {
  return (
    <Suspense>
      <Returned />
    </Suspense>
  );
}

function Returned() {
  const params = useSearchParams();
  const returned =
    params.get('checkout') === 'done' ? 'checkout' : params.get('pack') === 'done' ? 'pack' : null;
  return <PlanPage returned={returned} />;
}
