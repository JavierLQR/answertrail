'use client';

import type { DocumentView } from '@answertrail/contracts';
import { type ChangeEvent, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ApiError } from '@/lib/api';

import { useDeleteDocument } from '../mutations/use-delete-document';
import { useUploadDocument } from '../mutations/use-upload-document';
import { useDocuments } from '../queries/use-documents';
import { DocumentStatus } from './document-status';

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });

// Los errores de la API (y los de validación) llevan un código para el programa; a la persona, un
// texto. Los nuestros (checkFile, la subida a S3) ya vienen escritos para ella.
const friendly = (error: Error, fallback: string) =>
  error instanceof ApiError || error.name === 'ZodError' ? fallback : error.message;

/**
 * La página "Documentos": subir PDFs, ver en qué estado están y borrarlos. Hasta que lleguen los
 * avisos en vivo (Pusher, paso 5), la lista se actualiza al volver a la pestaña o con "Actualizar".
 */
export function DocumentsPage() {
  const documents = useDocuments();
  const upload = useUploadDocument();
  const remove = useDeleteDocument();
  const input = useRef<HTMLInputElement>(null);
  const items = documents.data?.pages.flatMap((page) => page.items) ?? [];

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // así se puede volver a elegir el mismo archivo
    if (file) upload.mutate(file);
  }

  function confirmDelete(document: DocumentView) {
    if (window.confirm(`¿Borrar "${document.fileName}"?`)) remove.mutate(document.id);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Documentos</h1>
          <p className="text-sm text-muted-foreground">
            Tus PDFs de seguridad: de aquí salen las respuestas. Solo PDF con texto, hasta 20 MB.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => documents.refetch()}
            disabled={documents.isFetching}
          >
            Actualizar
          </Button>
          <Button onClick={() => input.current?.click()} disabled={upload.isPending}>
            Subir PDF
          </Button>
          <input
            ref={input}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={choose}
          />
        </div>
      </div>

      {upload.progress !== null && (
        <div className="flex flex-col gap-1">
          <span className="text-sm">Subiendo… {upload.progress}%</span>
          <Progress value={upload.progress} />
        </div>
      )}
      {upload.error && (
        <p role="alert" className="text-sm text-destructive">
          {friendly(upload.error, 'No se pudo preparar la subida. Inténtalo de nuevo.')}
        </p>
      )}
      {remove.error && (
        <p role="alert" className="text-sm text-destructive">
          {friendly(remove.error, 'No se pudo borrar el documento. Inténtalo de nuevo.')}
        </p>
      )}

      {documents.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : documents.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar los documentos. Actualiza.</p>
      ) : items.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Todavía no hay documentos. Sube el primero con «Subir PDF».
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Tamaño</TableHead>
              <TableHead>Subido</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((document) => (
              <TableRow key={document.id}>
                <TableCell className="font-medium">{document.fileName}</TableCell>
                <TableCell>{formatSize(document.size)}</TableCell>
                <TableCell>{formatDate(document.createdAt)}</TableCell>
                <TableCell>
                  <DocumentStatus document={document} />
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => confirmDelete(document)}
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

      {documents.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          onClick={() => documents.fetchNextPage()}
          disabled={documents.isFetchingNextPage}
        >
          Cargar más
        </Button>
      )}
    </div>
  );
}
