'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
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
    // Mientras carga, el mismo marco con bloques grises: al llegar los datos no salta nada.
    return (
      <Shell
        user={
          <>
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-7 w-28" />
          </>
        }
      >
        <Skeleton className="h-8 w-64" />
      </Shell>
    );
  }
  if (!me) {
    return <p className="p-6 text-sm">No pudimos cargar tu sesión. Recarga la página.</p>;
  }
  return (
    <Shell
      user={
        <>
          <span>
            {me.name} · {me.companyName}
          </span>
          <Button variant="outline" size="sm" onClick={signOut}>
            Cerrar sesión
          </Button>
        </>
      }
    >
      {children}
    </Shell>
  );
}

/** El marco de las páginas privadas: cabecera con la marca y, a la derecha, quién eres. */
function Shell({ user, children }: { user: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="font-semibold">AnswerTrail</span>
        <div className="flex items-center gap-3 text-sm">{user}</div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
