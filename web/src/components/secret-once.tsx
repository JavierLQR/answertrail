'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';

/**
 * Un secreto recién creado (una llave, el secreto del webhook): se enseña esta única vez, con un
 * botón para copiarlo. En la API solo queda su huella o va cifrado: si se pierde, se crea otro.
 */
export function SecretOnce({
  title,
  secret,
  onDone,
}: {
  title: string;
  secret: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
  }
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-amber-400 p-4 text-sm"
    >
      <p className="font-medium">{title}</p>
      <p className="text-muted-foreground">Cópialo ahora: no se volverá a enseñar.</p>
      <code className="rounded bg-muted px-2 py-1 font-mono break-all">{secret}</code>
      <div className="flex gap-2">
        <Button size="sm" onClick={copy}>
          {copied ? 'Copiado' : 'Copiar'}
        </Button>
        <Button size="sm" variant="outline" onClick={onDone}>
          Ya lo guardé
        </Button>
      </div>
    </div>
  );
}
