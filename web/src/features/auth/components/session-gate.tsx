'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { UnauthorizedError } from '@/lib/api';

import { useMe } from '../hooks/use-me';
import { logout } from '../services/auth';

/**
 * La puerta de las páginas privadas: sin sesión, al login. Con sesión, una cabecera con quién eres
 * y "Cerrar sesión". Los datos los protege la API; esto solo evita enseñar una página vacía.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, error, isPending } = useMe();
  const signedOut = error instanceof UnauthorizedError;

  useEffect(() => {
    if (signedOut) router.replace('/login');
  }, [signedOut, router]);

  async function signOut() {
    await logout();
    queryClient.removeQueries({ queryKey: ['me'] });
    router.replace('/login');
  }

  if (isPending || signedOut) {
    return <p className="p-6 text-sm text-muted-foreground">Cargando…</p>;
  }
  if (!me) {
    return <p className="p-6 text-sm">No pudimos cargar tu sesión. Recarga la página.</p>;
  }
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="font-semibold">AnswerTrail</span>
        <div className="flex items-center gap-3 text-sm">
          <span>
            {me.name} · {me.companyName}
          </span>
          <Button variant="outline" size="sm" onClick={signOut}>
            Cerrar sesión
          </Button>
        </div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
