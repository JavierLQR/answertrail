'use client';

import type { ReactNode } from 'react';

import { SessionGate } from '@/features/auth/components/session-gate';
import { useMe } from '@/features/auth/hooks/use-me';
import { LiveUpdates } from '@/features/realtime/components/live-updates';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionGate>
      <Live />
      {children}
    </SessionGate>
  );
}

/** Los avisos en vivo de la empresa de la sesión (SessionGate ya garantiza que la hay). */
function Live() {
  const { data: me } = useMe();
  return me ? <LiveUpdates companyId={me.companyId} /> : null;
}
