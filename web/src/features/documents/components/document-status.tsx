import type { DocumentView } from '@answertrail/contracts';

import { Badge } from '@/components/ui/badge';
import { formatTime } from '@/lib/format';
import { useLiveProgress } from '@/lib/live-progress';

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

/** El estado de un documento: su avance mientras se indexa (avisos en vivo) y el motivo si falló. */
export function DocumentStatus({ document }: { document: DocumentView }) {
  const progress = useLiveProgress(document.id);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={VARIANTS[document.status]}>{LABELS[document.status]}</Badge>
      {document.status === 'INDEXING' && progress && (
        <span className="text-xs text-muted-foreground">
          {progress.waitingUntil
            ? `Esperando la cuota de la IA, hasta las ${formatTime(progress.waitingUntil)}`
            : `${Math.round((progress.done / progress.total) * 100)}%`}
        </span>
      )}
      {document.failureReason && (
        <span className="text-xs text-muted-foreground">{document.failureReason}</span>
      )}
    </div>
  );
}
