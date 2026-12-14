'use client';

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
import { formatDate } from '@/lib/format';

import { useActivity } from '../queries/use-activity';
import { describeEntry, whoLabel } from '../services/activity';

/**
 * "Actividad": quién hizo qué y cuándo en la empresa (personas, llaves de API, Stripe y el
 * sistema), lo más nuevo primero. Se guarda un año.
 */
export function ActivityPage() {
  const activity = useActivity();

  if (activity.isPending) return <ListSkeleton />;
  if (activity.isError) {
    return (
      <p className="text-sm text-destructive">No pudimos cargar la actividad. Recarga la página.</p>
    );
  }
  const entries = activity.data.pages.flatMap((page) => page.items);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          Quién hizo qué y cuándo, lo más nuevo primero. Se guarda un año.
        </p>
        <Button variant="outline" onClick={() => activity.refetch()} disabled={activity.isFetching}>
          Actualizar
        </Button>
      </div>
      {entries.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          Aún no hay actividad.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-0 whitespace-nowrap">Cuándo</TableHead>
              <TableHead className="w-0 whitespace-nowrap">Quién</TableHead>
              <TableHead>Qué</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {formatDate(entry.occurredAt)}
                </TableCell>
                <TableCell className="whitespace-nowrap">{whoLabel(entry)}</TableCell>
                <TableCell className="whitespace-normal">{describeEntry(entry)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {activity.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          onClick={() => activity.fetchNextPage()}
          disabled={activity.isFetchingNextPage}
        >
          {activity.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
        </Button>
      )}
    </div>
  );
}
