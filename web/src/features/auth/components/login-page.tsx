'use client';

import { GoogleLogin } from '@react-oauth/google';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError } from '@/lib/api';

import { loginWithGoogle } from '../services/auth';

const MESSAGES: Record<string, string> = {
  'not-invited': 'Tu email no tiene acceso a ninguna empresa. Pide una invitación.',
  'email-not-verified': 'Tu cuenta de Google no tiene el email verificado.',
};
const FALLBACK = 'No pudimos iniciar sesión. Inténtalo de nuevo.';

export function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  async function enter(idToken: string | undefined) {
    if (!idToken) return setError(FALLBACK);
    try {
      await loginWithGoogle(idToken);
      queryClient.clear(); // nada de la cuenta anterior sobrevive (ni `me` ni sus documentos)
      router.replace('/');
    } catch (cause) {
      setError(cause instanceof ApiError ? (MESSAGES[cause.code] ?? FALLBACK) : FALLBACK);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>AnswerTrail</CardTitle>
          <CardDescription>Entra con tu cuenta de Google.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4">
          <GoogleLogin
            onSuccess={(response) => enter(response.credential)}
            onError={() => setError(FALLBACK)}
          />
          {error && (
            <p role="alert" className="text-center text-sm text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
