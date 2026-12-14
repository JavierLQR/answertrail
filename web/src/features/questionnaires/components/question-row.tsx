'use client';

import type { QuestionView } from '@answertrail/contracts';
import { type KeyboardEvent, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { TableCell, TableRow } from '@/components/ui/table';
import { formatTime } from '@/lib/format';

import { useReviewQuestion } from '../mutations/use-questionnaire-actions';
import { reviewErrorMessage } from '../services/review';
import { QuestionStatus } from './questionnaire-status';

const HAS_RESULT = ['ANSWERED', 'TO_REVIEW', 'REVIEWED'];
const MAX_ANSWER = 4000;

/**
 * Una pregunta: su estado y su respuesta, con citas y motivo. Si `editable`, una con resultado se
 * puede corregir ("Corregir"), y una por revisar con borrador se puede aceptar tal cual ("Aceptar").
 * Se guarda sobre la versión que se ve: si otra persona la cambió, se avisa y no se pisa.
 */
export function QuestionRow({
  questionnaireId,
  question,
  editable,
}: {
  questionnaireId: string;
  question: QuestionView;
  editable: boolean;
}) {
  const review = useReviewQuestion(questionnaireId);
  const [draft, setDraft] = useState<string | null>(null);
  const correct = useRef<HTMLButtonElement>(null);
  const number = Number(question.id);
  const canReview = editable && HAS_RESULT.includes(question.status);
  const canAccept =
    question.status === 'TO_REVIEW' && !!question.answer && question.answer.length <= MAX_ANSWER;

  /** Cierra el editor y devuelve el foco a "Corregir". */
  function close() {
    setDraft(null);
    requestAnimationFrame(() => correct.current?.focus());
  }

  function save(answer: string) {
    review.mutate(
      { questionId: question.id, answer, basedOn: question.reviewedAt },
      { onSuccess: close },
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape') close();
  }

  return (
    <TableRow>
      <TableCell className="align-top text-muted-foreground">{number}</TableCell>
      <TableCell className="align-top whitespace-normal">{question.text}</TableCell>
      <TableCell className="align-top">
        <QuestionStatus status={question.status} />
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        {draft !== null ? (
          <div className="flex flex-col gap-2">
            <textarea
              aria-label={`Respuesta de la pregunta ${number}`}
              className="min-h-24 w-full rounded-md border bg-transparent p-2 text-sm"
              value={draft}
              maxLength={MAX_ANSWER}
              autoFocus
              onKeyDown={onKeyDown}
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => save(draft)}
                disabled={review.isPending || !draft.trim()}
              >
                Guardar
              </Button>
              <Button size="sm" variant="ghost" onClick={close} disabled={review.isPending}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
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
            {canReview && (
              <div className="flex gap-2">
                <Button
                  ref={correct}
                  size="sm"
                  variant="outline"
                  aria-label={`Corregir la pregunta ${number}`}
                  onClick={() => setDraft(question.answer ?? '')}
                >
                  Corregir
                </Button>
                {canAccept && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Aceptar la respuesta de la pregunta ${number}`}
                    onClick={() => save(question.answer!)}
                    disabled={review.isPending}
                  >
                    Aceptar
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {review.error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {reviewErrorMessage(review.error)}
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}
