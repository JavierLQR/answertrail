'use client';

import Link from 'next/link';

import { ListSkeleton } from '@/components/list-skeleton';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ApiError } from '@/lib/api';

import {
  useApproveQuestionnaire,
  useExportQuestionnaire,
  useRetryQuestionnaire,
} from '../mutations/use-questionnaire-actions';
import { useQuestionnaire } from '../queries/use-questionnaires';
import { noQuotaMessage, shownQuestionStatus } from '../services/quota';
import { exportErrorMessage, retryErrorMessage, reviewErrorMessage } from '../services/review';
import { QuestionRow } from './question-row';
import { QuestionnaireStatus } from './questionnaire-status';

/**
 * Un cuestionario: su estado y avance, y cada pregunta con su respuesta, sus citas (documento y
 * página) o el motivo por el que hay que revisarla. Con Pusher configurado, las preguntas se llenan
 * solas mientras se responden; si no, se actualiza con "Actualizar".
 */
export function QuestionnairePage({ id }: { id: string }) {
  const query = useQuestionnaire(id);
  const approve = useApproveQuestionnaire(id);
  const download = useExportQuestionnaire(id);
  const retry = useRetryQuestionnaire(id);

  const back = (
    <Link href="/questionnaires" className="text-sm text-muted-foreground hover:text-foreground">
      ← Cuestionarios
    </Link>
  );
  if (!id || query.isError) {
    // Sin id, con uno mal formado (400) o de otra empresa (404): para la persona, es lo mismo.
    const missing =
      !id || (query.error instanceof ApiError && [400, 404].includes(query.error.status));
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p className="text-sm text-destructive">
          {missing
            ? 'No existe ese cuestionario.'
            : 'No pudimos cargar el cuestionario. Actualiza.'}
        </p>
      </div>
    );
  }
  if (!query.data) return <ListSkeleton />;

  const { questionnaire, questions } = query.data;
  return (
    <div className="flex flex-col gap-6">
      {back}
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">{questionnaire.fileName}</h1>
          <QuestionnaireStatus questionnaire={questionnaire} />
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>
            Actualizar
          </Button>
          {(questionnaire.status === 'READY' || questionnaire.status === 'APPROVED') && (
            <Button
              variant="outline"
              onClick={() => download.mutate()}
              disabled={download.isPending}
            >
              {download.isPending ? 'Preparando…' : 'Descargar Excel'}
            </Button>
          )}
          {questionnaire.status === 'READY' && (
            <Button
              onClick={() => approve.mutate()}
              disabled={approve.isPending || questionnaire.toReview > 0}
            >
              Aprobar
            </Button>
          )}
        </div>
      </div>
      {questionnaire.status === 'READY' && questionnaire.toReview > 0 && (
        <p className="text-sm text-muted-foreground">
          Para aprobar, revisa antes las {questionnaire.toReview} que quedan por revisar.
        </p>
      )}
      {approve.error && (
        <p role="alert" className="text-sm text-destructive">
          {reviewErrorMessage(approve.error)}
        </p>
      )}
      {download.error && (
        <p role="alert" className="text-sm text-destructive">
          {exportErrorMessage(download.error)}
        </p>
      )}
      {questionnaire.status === 'ANSWERING' && (
        <Progress value={(questionnaire.done / questionnaire.total) * 100} />
      )}
      {questionnaire.status === 'SUBMITTED' && (
        <p className="text-sm text-muted-foreground">
          Esperando cupo: en cuanto se reserven sus {questionnaire.total} preguntas, empieza a
          responderse.
        </p>
      )}
      {questionnaire.status === 'NO_QUOTA' && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4 text-sm"
        >
          <p>{noQuotaMessage(questionnaire.total, questionnaire.quotaAvailable)}</p>
          <div className="flex gap-2">
            <Button onClick={() => retry.mutate()} disabled={retry.isPending}>
              {retry.isPending ? 'Reintentando…' : 'Reintentar'}
            </Button>
            <Link
              href="/settings/plan"
              className="self-center text-sm underline underline-offset-4"
            >
              Ir a Ajustes → Plan
            </Link>
          </div>
          {retry.error && <p className="text-destructive">{retryErrorMessage(retry.error)}</p>}
        </div>
      )}

      {questions.length === 0 ? (
        <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          {questionnaire.status === 'FAILED'
            ? 'No se pudo leer ninguna pregunta de este archivo.'
            : 'Leyendo las preguntas del archivo…'}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-0">Nº</TableHead>
              <TableHead className="w-2/5">Pregunta</TableHead>
              <TableHead className="w-0">Estado</TableHead>
              <TableHead>Respuesta</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {questions.map((question) => (
              <QuestionRow
                key={question.id}
                questionnaireId={id}
                question={{
                  ...question,
                  status: shownQuestionStatus(question.status, questionnaire.status),
                }}
                editable={questionnaire.status === 'ANSWERING' || questionnaire.status === 'READY'}
              />
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
