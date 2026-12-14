'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ChangeEvent, useRef } from 'react';

import { ListSkeleton } from '@/components/list-skeleton';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { UploadProgress } from '@/components/upload-progress';
import { formatDate } from '@/lib/format';
import { friendlyError } from '@/lib/friendly-error';

import { useUploadQuestionnaire } from '../mutations/use-upload-questionnaire';
import { useQuestionnaires } from '../queries/use-questionnaires';
import { QuestionnaireStatus } from './questionnaire-status';

/**
 * La página "Cuestionarios": subir el Excel o CSV de un cliente y ver cómo va cada uno. Al subirlo se
 * abre el cuestionario. Con Pusher configurado, los avisos en vivo la ponen al día sola; si no, se
 * actualiza con "Actualizar".
 */
export function QuestionnairesPage() {
  const questionnaires = useQuestionnaires();
  const upload = useUploadQuestionnaire();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const items = questionnaires.data?.pages.flatMap((page) => page.items) ?? [];

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // así se puede volver a elegir el mismo archivo
    if (file) {
      upload.mutate(file, { onSuccess: (id) => router.push(`/questionnaire?id=${id}`) });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Cuestionarios</h1>
          <p className="text-sm text-muted-foreground">
            El cuestionario de seguridad de tu cliente, en Excel (.xlsx) o CSV, hasta 5 MB: una
            pregunta por fila, en la columna «Pregunta» o en la primera.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => questionnaires.refetch()}
            disabled={questionnaires.isFetching}
          >
            Actualizar
          </Button>
          <Button onClick={() => input.current?.click()} disabled={upload.isPending}>
            Subir cuestionario
          </Button>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            onChange={choose}
          />
        </div>
      </div>

      <UploadProgress progress={upload.progress} />
      {upload.error && (
        <p role="alert" className="text-sm text-destructive">
          {friendlyError(upload.error, 'No se pudo preparar la subida. Inténtalo de nuevo.')}
        </p>
      )}

      {questionnaires.isPending ? (
        <ListSkeleton />
      ) : questionnaires.isError ? (
        <p className="text-sm text-destructive">No pudimos cargar los cuestionarios. Actualiza.</p>
      ) : items.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Todavía no hay cuestionarios. Sube el primero con «Subir cuestionario».
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Subido</TableHead>
              <TableHead>Estado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((questionnaire) => (
              <TableRow key={questionnaire.id}>
                <TableCell className="font-medium">
                  <Link href={`/questionnaire?id=${questionnaire.id}`} className="hover:underline">
                    {questionnaire.fileName}
                  </Link>
                </TableCell>
                <TableCell>{formatDate(questionnaire.createdAt)}</TableCell>
                <TableCell>
                  <QuestionnaireStatus questionnaire={questionnaire} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {questionnaires.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          onClick={() => questionnaires.fetchNextPage()}
          disabled={questionnaires.isFetchingNextPage}
        >
          Cargar más
        </Button>
      )}
    </div>
  );
}
