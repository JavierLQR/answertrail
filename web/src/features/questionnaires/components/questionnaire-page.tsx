'use client';

import type { QuestionView } from '@answertrail/contracts';
import Link from 'next/link';

import { ListSkeleton } from '@/components/list-skeleton';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ApiError } from '@/lib/api';
import { formatTime } from '@/lib/format';

import { useQuestionnaire } from '../queries/use-questionnaires';
import { QuestionnaireStatus, QuestionStatus } from './questionnaire-status';

/**
 * Un cuestionario: su estado y avance, y cada pregunta con su respuesta, sus citas (documento y
 * página) o el motivo por el que hay que revisarla. Con Pusher configurado, las preguntas se llenan
 * solas mientras se responden; si no, se actualiza con "Actualizar".
 */
export function QuestionnairePage({ id }: { id: string }) {
  const query = useQuestionnaire(id);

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
        <Button variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>
          Actualizar
        </Button>
      </div>
      {questionnaire.status === 'ANSWERING' && (
        <Progress value={(questionnaire.done / questionnaire.total) * 100} />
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
              <TableRow key={question.id}>
                <TableCell className="align-top text-muted-foreground">
                  {Number(question.id)}
                </TableCell>
                <TableCell className="align-top whitespace-normal">{question.text}</TableCell>
                <TableCell className="align-top">
                  <QuestionStatus status={question.status} />
                </TableCell>
                <TableCell className="align-top whitespace-normal">
                  <Answer question={question} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

/** La respuesta, de dónde sale ("politica.pdf · pág. 3") y, si hay que revisarla, por qué. */
function Answer({ question }: { question: QuestionView }) {
  return (
    <div className="flex flex-col gap-1">
      {question.answer && <p>{question.answer}</p>}
      {question.citations.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {question.citations
            .map((citation) => `${citation.documentName} · pág. ${citation.page}`)
            .join(' — ')}
        </p>
      )}
      {question.reason && <p className="text-xs text-muted-foreground">{question.reason}</p>}
      {question.status === 'WAITING' && question.nextAttemptAt && (
        <p className="text-xs text-muted-foreground">
          Se vuelve a intentar a las {formatTime(question.nextAttemptAt)}
        </p>
      )}
    </div>
  );
}
