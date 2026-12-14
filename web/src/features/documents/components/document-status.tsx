import type { DocumentView } from '@answertrail/contracts';

import { Badge } from '@/components/ui/badge';

const LABELS: Record<DocumentView['status'], string> = {
  PENDING: 'En cola',
  EXTRACTING: 'Leyendo',
  INDEXING: 'Indexando',
  READY: 'Listo',
  FAILED: 'Falló',
};

const VARIANTS: Record<DocumentView['status'], 'default' | 'secondary' | 'destructive'> = {
  PENDING: 'secondary',
  EXTRACTING: 'secondary',
  INDEXING: 'secondary',
  READY: 'default',
  FAILED: 'destructive',
};

/** El estado de un documento, y el motivo si falló. */
export function DocumentStatus({ document }: { document: DocumentView }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={VARIANTS[document.status]}>{LABELS[document.status]}</Badge>
      {document.failureReason && (
        <span className="text-xs text-muted-foreground">{document.failureReason}</span>
      )}
    </div>
  );
}
