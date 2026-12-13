'use client';

import { useMe } from '../hooks/use-me';

/** La portada tras entrar. La SessionGate ya garantiza que hay sesión. */
export function Home() {
  const { data: me } = useMe();
  if (!me) return null;
  return (
    <h1 className="text-2xl font-semibold">
      Hola, {me.name} ({me.companyName})
    </h1>
  );
}
