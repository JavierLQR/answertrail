'use client';

import type { ReactNode } from 'react';

import { SettingsNav } from '@/components/settings-nav';
import { useMe } from '@/features/auth/hooks/use-me';

/** "Ajustes": solo para un admin (la API lo exige igual; esto solo es la vista). */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  if (!me) return null;
  if (me.role !== 'admin') {
    return <p className="text-sm text-muted-foreground">Solo un admin puede ver los ajustes.</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Ajustes</h1>
      <SettingsNav />
      {children}
    </div>
  );
}
