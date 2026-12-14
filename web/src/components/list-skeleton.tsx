import { Skeleton } from '@/components/ui/skeleton';

/** Unas filas grises mientras carga una lista o una tabla. */
export function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}
