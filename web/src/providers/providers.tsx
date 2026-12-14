'use client';

import { GoogleOAuthProvider } from '@react-oauth/google';
import { QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';

import { createQueryClient } from './query-client';

/** Lo que necesita toda la web: el cliente de Google (para el login) y la caché de datos. */
export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Sin sesión (un 401 que el refresco no arregló), a la página de entrar.
  const [queryClient] = useState(() => createQueryClient(() => router.replace('/login')));
  return (
    <GoogleOAuthProvider clientId={process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? ''}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </GoogleOAuthProvider>
  );
}
