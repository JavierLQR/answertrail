'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { UnauthorizedError } from '@/lib/api';

import { useMe } from '../hooks/use-me';
import { logout } from '../services/auth';

/**
 * La puerta de las páginas privadas: mientras se sabe quién eres, el esqueleto; con sesión, la
 * cabecera con quién eres y "Cerrar sesión". Sin sesión, el 401 lleva al login (lo hace la caché de
 * datos, ver providers/query-client.ts). Los datos los protege la API: esto solo es la vista.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, error, isPending } = useMe();
  const signedOut = error instanceof UnauthorizedError;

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
      admin={me.role === 'admin'}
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

/**
 * El marco de las páginas privadas: cabecera con la marca y, a la derecha, quién eres. "Ajustes"
 * solo se enseña a un admin.
 */
function Shell({
  user,
  admin = false,
  children,
}: {
  user: ReactNode;
  admin?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <nav className="flex items-center gap-5 text-sm">
          <span className="text-base font-semibold">AnswerTrail</span>
          <Link href="/" className="text-muted-foreground hover:text-foreground">
            Inicio
          </Link>
          <Link href="/documents" className="text-muted-foreground hover:text-foreground">
            Documentos
          </Link>
          <Link href="/questionnaires" className="text-muted-foreground hover:text-foreground">
            Cuestionarios
          </Link>
          {admin && (
            <Link href="/settings/team" className="text-muted-foreground hover:text-foreground">
              Ajustes
            </Link>
          )}
        </nav>
        <div className="flex items-center gap-3 text-sm">{user}</div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
