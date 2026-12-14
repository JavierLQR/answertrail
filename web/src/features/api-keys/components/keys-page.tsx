'use client';

import type { ApiKeyView } from '@answertrail/contracts';
import { type FormEvent, useState } from 'react';

import { ListSkeleton } from '@/components/list-skeleton';
import { SecretOnce } from '@/components/secret-once';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { errorText } from '@/lib/error-text';
import { formatDate } from '@/lib/format';
import { lastError } from '@/lib/last-error';

import { useKeyActions } from '../mutations/use-key-actions';
import { useKeys } from '../queries/use-keys';
import { KEY_ERRORS } from '../services/keys';

/**
 * "Llaves de API": un sistema de la empresa cambia su llave por un JWT (POST /auth/token) y con él
 * lista y ve cuestionarios, y exporta los aprobados. El secreto se ve una sola vez, al crearla.
 */
export function KeysPage() {
  const keys = useKeys();
  const { create, remove } = useKeyActions();
  const [name, setName] = useState('');
  const failed = lastError([create, remove]);

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate(name, { onSuccess: () => setName('') });
  }

  function confirmDelete(key: ApiKeyView) {
    const question = `¿Borrar la llave "${key.name}"? El sistema que la use dejará de entrar.`;
    if (window.confirm(question)) remove.mutate(key.keyId);
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          Nombre
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="ERP, Compras…"
            className="h-9 w-72 rounded-md border bg-transparent px-3 text-sm"
          />
        </label>
        <Button type="submit" disabled={create.isPending}>
          Crear llave
        </Button>
      </form>
      {create.data && (
        <SecretOnce
          title={`La llave "${create.data.name}"`}
          secret={create.data.secret}
          onDone={() => create.reset()}
        />
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(failed, KEY_ERRORS, 'No se pudo guardar. Inténtalo de nuevo.')}
        </p>
      )}
      {keys.isPending ? (
        <ListSkeleton />
      ) : keys.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar las llaves. Recarga la página.</p>
      ) : keys.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Todavía no hay llaves.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Llave</TableHead>
              <TableHead>Creada</TableHead>
              <TableHead>Por</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.data.items.map((key) => (
              <TableRow key={key.keyId}>
                <TableCell className="font-medium">{key.name}</TableCell>
                <TableCell className="font-mono">{key.prefix}</TableCell>
                <TableCell>{formatDate(key.createdAt)}</TableCell>
                <TableCell>{key.createdBy ?? '—'}</TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Borrar la llave ${key.name}`}
                    onClick={() => confirmDelete(key)}
                    disabled={remove.isPending}
                  >
                    Borrar
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
