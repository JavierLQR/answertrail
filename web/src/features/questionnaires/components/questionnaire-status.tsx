import type { QuestionnaireView, QuestionView } from '@answertrail/contracts';

import { Badge } from '@/components/ui/badge';

type Variant = 'default' | 'secondary' | 'destructive' | 'outline';

const STATUS: Record<QuestionnaireView['status'], [string, Variant]> = {
  PENDING: ['En cola', 'secondary'],
  PARSING: ['Leyendo', 'secondary'],
  SUBMITTED: ['Esperando cupo', 'secondary'],
  NO_QUOTA: ['Sin cupo', 'destructive'],
  ANSWERING: ['Respondiendo', 'secondary'],
  READY: ['Listo', 'default'],
  APPROVED: ['Aprobado', 'default'],
  FAILED: ['Falló', 'destructive'],
};

const QUESTION_STATUS: Record<QuestionView['status'], [string, Variant]> = {
  HELD: ['Esperando cupo', 'secondary'],
  PENDING: ['Pendiente', 'secondary'],
  WAITING: ['Esperando la cuota de la IA', 'outline'],
  ANSWERED: ['Respondida', 'default'],
  TO_REVIEW: ['Por revisar', 'destructive'],
  REVIEWED: ['Revisada', 'default'],
};

/** "3 de 12 procesadas" mientras se responde (también las que irán a revisión); al terminar, cuántas quedan por revisar. */
function progressText({ status, done, total, toReview }: QuestionnaireView): string | null {
  if (status === 'ANSWERING') return `${done} de ${total} procesadas`;
  if (status !== 'READY' && status !== 'APPROVED') return null;
  return toReview > 0 ? `${toReview} de ${total} por revisar` : `Las ${total} respondidas`;
}

/** El estado de un cuestionario, su avance y el motivo si falló. */
export function QuestionnaireStatus({ questionnaire }: { questionnaire: QuestionnaireView }) {
  const [label, variant] = STATUS[questionnaire.status];
  const progress = progressText(questionnaire);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={variant}>{label}</Badge>
      {progress && <span className="text-xs text-muted-foreground">{progress}</span>}
      {questionnaire.failureReason && (
        <span className="text-xs text-muted-foreground">{questionnaire.failureReason}</span>
      )}
    </div>
  );
}

export function QuestionStatus({ status }: { status: QuestionView['status'] }) {
  const [label, variant] = QUESTION_STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}
