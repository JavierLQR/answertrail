'use client';

import type { WebhookSaved, WebhookView } from '@answertrail/contracts';
import { type FormEvent, useState } from 'react';

import { ListSkeleton } from '@/components/list-skeleton';
import { SecretOnce } from '@/components/secret-once';
import { Badge } from '@/components/ui/badge';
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

import { useWebhookActions } from '../mutations/use-webhook-actions';
import { useDeliveries, useWebhook } from '../queries/use-webhook';
import { deliveryResult } from '../services/deliveries';
import { WEBHOOK_ERRORS } from '../services/webhook';

/**
 * "Webhook": la URL a la que se avisa cuando una persona aprueba un cuestionario, el secreto con
 * que se firman los avisos (se ve una vez, al crearlo o rotarlo) y las últimas entregas.
 */
export function WebhookPage() {
  const webhook = useWebhook();
  const { save, rotate, remove } = useWebhookActions();
  const failed = lastError([save, rotate, remove]);
  // El secreto recién creado se queda a la vista hasta "Ya lo guardé": cambiar la URL después no
  // lo esconde, y quitar el webhook sí (ya no firma nada).
  const [secret, setSecret] = useState<string | null>(null);
  const keepSecret = (saved: WebhookSaved) => {
    if (saved.secret) setSecret(saved.secret);
  };

  return (
    <div className="flex flex-col gap-6">
      {webhook.isPending ? (
        <ListSkeleton />
      ) : webhook.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar el webhook. Recarga la página.</p>
      ) : (
        <>
          <UrlForm
            key={webhook.data.webhook?.url ?? ''}
            current={webhook.data.webhook}
            saving={save.isPending}
            onSave={(url) => save.mutate(url, { onSuccess: keepSecret })}
          />
          {webhook.data.webhook && (
            <Subscription
              webhook={webhook.data.webhook}
              busy={rotate.isPending || remove.isPending}
              onRotate={() => {
                const question =
                  '¿Crear un secreto nuevo? El actual seguirá firmando 24 horas, para que cambies el tuyo.';
                if (window.confirm(question)) rotate.mutate(undefined, { onSuccess: keepSecret });
              }}
              onRemove={() => {
                if (window.confirm('¿Quitar el webhook? Dejarán de llegar los avisos.')) {
                  remove.mutate(undefined, { onSuccess: () => setSecret(null) });
                }
              }}
            />
          )}
        </>
      )}
      {secret && (
        <SecretOnce title="El secreto del webhook" secret={secret} onDone={() => setSecret(null)} />
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(failed, WEBHOOK_ERRORS, 'No se pudo guardar. Inténtalo de nuevo.')}
        </p>
      )}
      <Deliveries />
    </div>
  );
}

function UrlForm({
  current,
  saving,
  onSave,
}: {
  current: WebhookView | null;
  saving: boolean;
  onSave: (url: string) => void;
}) {
  const [url, setUrl] = useState(current?.url ?? '');
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave(url.trim());
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        URL
        <input
          type="url"
          required
          maxLength={300}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://tu-sistema.com/webhooks/answertrail"
          className="h-9 w-[28rem] max-w-full rounded-md border bg-transparent px-3 text-sm"
        />
      </label>
      <Button type="submit" disabled={saving}>
        {current ? 'Cambiar URL' : 'Guardar'}
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        Avisamos con un POST firmado (Standard Webhooks) cuando se aprueba un cuestionario.
      </p>
    </form>
  );
}

function Subscription({
  webhook,
  busy,
  onRotate,
  onRemove,
}: {
  webhook: WebhookView;
  busy: boolean;
  onRotate: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span>
        Secreto <code className="font-mono">{webhook.secretPrefix}</code>, creado el{' '}
        {formatDate(webhook.secretCreatedAt)}.
      </span>
      {webhook.previousSecretExpiresAt && (
        <span className="text-muted-foreground">
          El anterior sigue firmando hasta el {formatDate(webhook.previousSecretExpiresAt)}.
        </span>
      )}
      <Button variant="outline" size="sm" onClick={onRotate} disabled={busy}>
        Rotar secreto
      </Button>
      <Button variant="ghost" size="sm" onClick={onRemove} disabled={busy}>
        Quitar webhook
      </Button>
    </div>
  );
}

function Deliveries() {
  const deliveries = useDeliveries();
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Últimas entregas</h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => deliveries.refetch()}
          disabled={deliveries.isFetching}
        >
          Actualizar
        </Button>
      </div>
      {deliveries.isPending ? (
        <ListSkeleton />
      ) : deliveries.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar las entregas.</p>
      ) : deliveries.data.items.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Todavía no hay entregas: llegan cuando se aprueba un cuestionario.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cuándo</TableHead>
              <TableHead>Evento</TableHead>
              <TableHead>Intento</TableHead>
              <TableHead>Resultado</TableHead>
              <TableHead>Tardó</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {deliveries.data.items.map((delivery) => {
              const result = deliveryResult(delivery);
              return (
                <TableRow key={delivery.deliveryId}>
                  <TableCell>{formatDate(delivery.createdAt)}</TableCell>
                  <TableCell>{delivery.eventType}</TableCell>
                  <TableCell>{delivery.attempt}</TableCell>
                  <TableCell>
                    <Badge variant={result.ok ? 'secondary' : 'destructive'}>{result.text}</Badge>
                  </TableCell>
                  <TableCell>{delivery.durationMs} ms</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
