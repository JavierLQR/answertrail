'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import { QuestionnairePage } from '@/features/questionnaires/components/questionnaire-page';

// La web es estática (output: 'export'): sin rutas dinámicas, el id va en la query (?id=q_…).
export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}

function ById() {
  return <QuestionnairePage id={useSearchParams().get('id') ?? ''} />;
}
