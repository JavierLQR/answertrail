// Dependencias de mentira para los tests: la tabla y S3 en memoria, con las mismas reglas que el
// almacén de verdad (las condiciones de cada paso, el contador y el orden de las preguntas).
import { randomUUID } from 'node:crypto';
import type { QuestionnaireStatus, QuestionStatus } from '@answertrail/contracts';
import { ulid } from 'ulid';

import { questionId } from './keys';
import {
  HAS_RESULT,
  type QuestionnaireRecord,
  type QuestionnaireRef,
  type QuestionnairesDeps,
  type QuestionRecord,
} from './types';

const key = (ref: QuestionnaireRef) => `${ref.companyId}/${ref.questionnaireId}`;

export function fakeDeps() {
  const questionnaires = new Map<string, QuestionnaireRecord>();
  const questions = new Map<string, QuestionRecord[]>();
  const files = new Map<string, Uint8Array>();
  const presigned: { key: string; size: number; format: string }[] = [];
  const downloads: { key: string; fileName: string }[] = [];
  /** Qué se leyó con lectura fuerte (para comprobar las que deciden un resultado). */
  const consistentReads: string[] = [];

  const move = (
    ref: QuestionnaireRef,
    from: QuestionnaireStatus[],
    changes: Partial<QuestionnaireRecord>,
  ): QuestionnaireRecord | undefined => {
    const current = questionnaires.get(key(ref));
    if (!current || !from.includes(current.status)) return undefined;
    const next = { ...current, ...changes };
    questionnaires.set(key(ref), next);
    return { ...next };
  };
  const question = (ref: QuestionnaireRef, id: string) =>
    (questions.get(ref.questionnaireId) ?? []).find((q) => q.questionId === id);
  const moveQuestion = (
    ref: QuestionnaireRef,
    id: string,
    from: QuestionStatus[],
    changes: Partial<QuestionRecord>,
  ) => {
    const current = question(ref, id);
    // Como la condición del almacén: la clave de la pregunta no lleva la empresa, se comprueba aparte.
    if (!current || current.companyId !== ref.companyId || !from.includes(current.status)) {
      return false;
    }
    Object.assign(current, changes);
    return true;
  };

  const deps: QuestionnairesDeps = {
    newQuestionnaireId: () => `q_${ulid()}`,
    newCorrelationId: () => randomUUID(),
    now: () => new Date('2026-12-13T12:00:00.000Z'),
    async createQuestionnaire(record) {
      questionnaires.set(key(record), { ...record });
    },
    async getQuestionnaire(ref, options) {
      if (options?.consistent) consistentReads.push('questionnaire');
      const record = questionnaires.get(key(ref));
      return record && { ...record };
    },
    async listQuestionnaires(companyId, cursor) {
      const all = [...questionnaires.values()]
        .filter((q) => q.companyId === companyId && (!cursor || q.questionnaireId < cursor))
        .sort((a, b) => b.questionnaireId.localeCompare(a.questionnaireId));
      const items = all.slice(0, 25);
      return { items, nextCursor: all.length > 25 ? items[24]!.questionnaireId : null };
    },
    async removePending(ref) {
      if (questionnaires.get(key(ref))?.status !== 'PENDING') return false;
      return questionnaires.delete(key(ref));
    },
    async getQuestions(id, options) {
      if (options?.consistent) consistentReads.push('questions');
      return (questions.get(id) ?? []).map((q) => ({ ...q }));
    },
    async claimQuestionnaire(ref) {
      return move(ref, ['PENDING', 'PARSING'], { status: 'PARSING', expiresAt: undefined });
    },
    async saveQuestions(questionnaire, list) {
      // Como el almacén: las que ya existen no se pisan.
      const saved = questions.get(questionnaire.questionnaireId) ?? [];
      list.forEach((q, i) => {
        if (saved.some((s) => s.questionId === questionId(i + 1))) return;
        saved.push({
          questionnaireId: questionnaire.questionnaireId,
          questionId: questionId(i + 1),
          companyId: questionnaire.companyId,
          correlationId: questionnaire.correlationId,
          uploadedBy: questionnaire.uploadedBy,
          fileName: questionnaire.fileName,
          row: q.row,
          text: q.text,
          status: 'HELD',
        });
      });
      questions.set(questionnaire.questionnaireId, saved);
    },
    async submitQuestionnaire(ref, total, layout) {
      return move(ref, ['PARSING'], { status: 'SUBMITTED', total, ...layout }) !== undefined;
    },
    async startAnswering(ref) {
      return move(ref, ['SUBMITTED'], { status: 'ANSWERING' }) !== undefined;
    },
    async releaseQuestions(ref) {
      let released = 0;
      for (const question of questions.get(ref.questionnaireId) ?? []) {
        if (question.companyId !== ref.companyId || question.status !== 'HELD') continue;
        question.status = 'PENDING';
        released += 1;
      }
      return released;
    },
    async blockQuestionnaire(ref, available) {
      return (
        move(ref, ['SUBMITTED'], { status: 'NO_QUOTA', quotaAvailable: available }) !== undefined
      );
    },
    async markExported(ref, by, at) {
      const current = questionnaires.get(key(ref));
      if (current)
        questionnaires.set(key(ref), { ...current, lastExportedAt: at, lastExportedBy: by });
    },
    async resubmitQuestionnaire(ref) {
      return move(ref, ['NO_QUOTA'], { status: 'SUBMITTED' });
    },
    async failQuestionnaire(ref, reason) {
      return (
        move(ref, ['PENDING', 'PARSING'], {
          status: 'FAILED',
          failureReason: reason,
          expiresAt: undefined,
        }) !== undefined
      );
    },
    async recordAnswer(ref, id, result) {
      // Transacción: la cabecera tiene que existir y estar leyéndose o respondiéndose.
      const current = questionnaires.get(key(ref));
      const question = (questions.get(ref.questionnaireId) ?? []).find((q) => q.questionId === id);
      const questionOk =
        question?.companyId === ref.companyId && ['PENDING', 'WAITING'].includes(question.status);
      if (!questionOk) return false;
      // Como DynamoDB: si solo falla la condición de la cabecera, la transacción se cancela (error).
      if (!current || !['PARSING', 'ANSWERING'].includes(current.status)) {
        throw new Error(
          'TransactionCanceledException: la cabecera no está en PARSING ni ANSWERING',
        );
      }
      moveQuestion(ref, id, ['PENDING', 'WAITING'], { ...result, nextAttemptAt: undefined });
      current.done += 1;
      if (result.status === 'TO_REVIEW') current.toReview += 1;
      return true;
    },
    async delayQuestion(ref, id, reason, nextAttemptAt) {
      return moveQuestion(ref, id, ['PENDING', 'WAITING'], {
        status: 'WAITING',
        reason,
        nextAttemptAt,
      });
    },
    async approveQuestionnaire(ref, approvedBy, approvedAt) {
      const current = questionnaires.get(key(ref));
      if (!current || current.status !== 'READY' || current.toReview !== 0) return undefined;
      return move(ref, ['READY'], { status: 'APPROVED', approvedBy, approvedAt });
    },
    async reviewQuestion(ref, id, answer, basedOn, reviewedBy, reviewedAt) {
      const current = question(ref, id);
      if (!current || current.companyId !== ref.companyId || !HAS_RESULT.includes(current.status)) {
        return { outcome: 'not-found' };
      }
      // Como la transacción: primero la cabecera (aprobado), después la versión (cambiada).
      const header = questionnaires.get(key(ref))!;
      if (!['ANSWERING', 'READY'].includes(header.status)) return { outcome: 'approved' };
      if ((current.reviewedAt ?? null) !== basedOn) return { outcome: 'changed' };
      if (current.status === 'TO_REVIEW') header.toReview -= 1;
      Object.assign(current, {
        status: 'REVIEWED',
        answer,
        reason: undefined,
        reviewedBy,
        reviewedAt,
      });
      return { outcome: 'reviewed', question: { ...current } };
    },
    async markReadyIfDone(ref) {
      const current = questionnaires.get(key(ref));
      if (!current || current.done !== current.total) return false;
      return move(ref, ['ANSWERING'], { status: 'READY' }) !== undefined;
    },
    async presignUpload(fileKey, size, format) {
      presigned.push({ key: fileKey, size, format });
      return {
        url: 'https://s3.test/answertrail-questionnaires-test',
        fields: { key: fileKey },
        expiresAt: '2026-12-13T12:15:00.000Z',
      };
    },
    async writeExport(fileKey, bytes) {
      files.set(fileKey, bytes);
    },
    async presignDownload(fileKey, fileName) {
      downloads.push({ key: fileKey, fileName });
      return { url: `https://s3.test/download/${fileKey}`, expiresAt: '2026-12-13T12:15:00.000Z' };
    },
    async readFile(fileKey) {
      const file = files.get(fileKey);
      if (!file) throw new Error(`NoSuchKey: ${fileKey}`);
      return new Uint8Array(file);
    },
  };

  return { deps, questionnaires, questions, files, presigned, downloads, consistentReads };
}
