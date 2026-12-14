// Los tipos de questionnaires y lo que la lógica necesita de fuera: la tabla y los archivos. La lógica
// recibe estas interfaces; el almacén (store/) las implementa con DynamoDB y S3, y los tests con memoria.
import type {
  Citation,
  QuestionnaireStatus,
  QuestionStatus,
  UploadTicket,
} from '@answertrail/contracts';

export type QuestionnaireFormat = 'xlsx' | 'csv';
export type QuestionnaireRef = { companyId: string; questionnaireId: string };

export type QuestionnaireRecord = QuestionnaireRef & {
  fileName: string;
  size: number;
  format: QuestionnaireFormat;
  status: QuestionnaireStatus;
  total: number;
  done: number;
  toReview: number;
  failureReason?: string;
  uploadedBy: string;
  correlationId: string;
  createdAt: string;
  /** Solo mientras está en PENDING: si el archivo nunca llega, el TTL lo borra (segundos epoch). */
  expiresAt?: number;
  approvedBy?: string;
  approvedAt?: string;
  /** Cuántas preguntas quedaban cuando se quedó sin cupo (NO_QUOTA): la web dice cuántas faltan. */
  quotaAvailable?: number;
  /** La última descarga del Excel: cuándo y quién (una persona o `key:<keyId>`), para el historial. */
  lastExportedAt?: string;
  lastExportedBy?: string;
  /** Dónde estaban las preguntas (para exportar): la hoja, desde 0, y la fila de la cabecera, desde 1. */
  sheet?: number;
  headerRow?: number;
};

export type QuestionRecord = {
  questionnaireId: string;
  /** El número en la hoja, con 4 cifras: "0042". */
  questionId: string;
  companyId: string;
  /** Los de la cabecera: el relay los pone en el sobre de QuestionReceived sin leerla. */
  correlationId: string;
  uploadedBy: string;
  row: number;
  text: string;
  status: QuestionStatus;
  answer?: string;
  citations?: Citation[];
  reason?: string;
  nextAttemptAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  /** El nombre del archivo del cuestionario, para el historial (fase 4; no en las de antes). */
  fileName?: string;
};

/** El resultado de una pregunta, tal como llega en QuestionAnswered. */
type AnswerResult = {
  status: 'ANSWERED' | 'TO_REVIEW';
  answer: string;
  citations: Citation[];
  reason?: string;
};

export interface QuestionnairesStore {
  createQuestionnaire(record: QuestionnaireRecord): Promise<void>;
  /** `consistent`: lectura fuerte, para decidir algo justo después de una escritura. */
  getQuestionnaire(
    ref: QuestionnaireRef,
    options?: { consistent?: boolean },
  ): Promise<QuestionnaireRecord | undefined>;
  listQuestionnaires(
    companyId: string,
    cursor?: string,
  ): Promise<{ items: QuestionnaireRecord[]; nextCursor: string | null }>;
  /** Borra uno que sigue en PENDING (una subida que no llegó a S3). false si no estaba así. */
  removePending(ref: QuestionnaireRef): Promise<boolean>;
  /** Todas las preguntas, en el orden de la hoja. */
  getQuestions(
    questionnaireId: string,
    options?: { consistent?: boolean },
  ): Promise<QuestionRecord[]>;
  /** PENDING o PARSING → PARSING, sin caducidad. undefined si no estaba en esos estados. */
  claimQuestionnaire(ref: QuestionnaireRef): Promise<QuestionnaireRecord | undefined>;
  /**
   * Guarda las preguntas retenidas (HELD, Q#0001…) hasta que haya cupo; las que ya existen no se
   * tocan.
   */
  saveQuestions(
    questionnaire: QuestionnaireRecord,
    questions: { row: number; text: string }[],
  ): Promise<void>;
  /** PARSING → SUBMITTED (espera cupo) con su total, y dónde estaban las preguntas. */
  submitQuestionnaire(
    ref: QuestionnaireRef,
    total: number,
    layout?: { sheet: number; headerRow: number },
  ): Promise<boolean>;
  /** SUBMITTED → ANSWERING: hay cupo. */
  startAnswering(ref: QuestionnaireRef): Promise<boolean>;
  /** Sus preguntas HELD → PENDING (salen a responderse). Las demás no se tocan. Cuántas soltó. */
  releaseQuestions(ref: QuestionnaireRef): Promise<number>;
  /** SUBMITTED → NO_QUOTA: no hubo cupo; apunta cuántas quedaban. */
  blockQuestionnaire(ref: QuestionnaireRef, available: number): Promise<boolean>;
  /** Apunta la última descarga del Excel: cuándo y quién (el relay publica QuestionnaireExported). */
  markExported(ref: QuestionnaireRef, by: string, at: string): Promise<void>;
  /** NO_QUOTA → SUBMITTED (reintentar tras comprar el paquete). La cabecera nueva, o undefined. */
  resubmitQuestionnaire(ref: QuestionnaireRef): Promise<QuestionnaireRecord | undefined>;
  /** PENDING o PARSING → FAILED con su motivo. */
  failQuestionnaire(ref: QuestionnaireRef, reason: string): Promise<boolean>;
  /** La respuesta y el contador, en una transacción. false si ya tenía resultado o no es de esa empresa. */
  recordAnswer(ref: QuestionnaireRef, questionId: string, result: AnswerResult): Promise<boolean>;
  /** PENDING o WAITING → WAITING con su hora nueva (espera la cuota de Gemini), si es de esa empresa. */
  delayQuestion(
    ref: QuestionnaireRef,
    questionId: string,
    reason: string,
    nextAttemptAt: string,
  ): Promise<boolean>;
  /** ANSWERING → READY si ya están todas (done = total). Solo una llamada lo consigue. */
  markReadyIfDone(ref: QuestionnaireRef): Promise<boolean>;
  /** READY sin nada por revisar → APPROVED. Devuelve la cabecera aprobada, o undefined si no se pudo. */
  approveQuestionnaire(
    ref: QuestionnaireRef,
    approvedBy: string,
    approvedAt: string,
  ): Promise<QuestionnaireRecord | undefined>;
  /**
   * Una persona corrige o acepta una pregunta con resultado: pasa a REVIEWED y, si estaba por
   * revisar, toReview baja uno, en la misma transacción. `basedOn` es el `reviewedAt` que veía (null
   * si nadie la había revisado): si ya no es el de ahora, otra persona la cambió (`changed`).
   */
  reviewQuestion(
    ref: QuestionnaireRef,
    questionId: string,
    answer: string,
    basedOn: string | null,
    reviewedBy: string,
    reviewedAt: string,
  ): Promise<ReviewOutcome>;
}

type ReviewOutcome =
  | { outcome: 'reviewed'; question: QuestionRecord }
  | { outcome: 'not-found' | 'approved' | 'changed' };

/** Una pregunta "tiene resultado" (se puede revisar) desde ANSWERED o TO_REVIEW. */
export const HAS_RESULT: QuestionRecord['status'][] = ['ANSWERED', 'TO_REVIEW', 'REVIEWED'];

/** Lo que necesita la API: la tabla, el permiso de subida, y de dónde salen los ids y la hora. */
export type QuestionnairesDeps = QuestionnairesStore &
  QuestionnaireFiles & {
    newQuestionnaireId(): string;
    newCorrelationId(): string;
    now(): Date;
  };

/** Lo que necesita el parser: reclamar, leer el archivo, guardar las preguntas y empezar. */
export type ParserDeps = Pick<
  QuestionnairesStore,
  | 'claimQuestionnaire'
  | 'saveQuestions'
  | 'submitQuestionnaire'
  | 'failQuestionnaire'
  | 'markReadyIfDone'
> &
  Pick<QuestionnaireFiles, 'readFile'>;

/** Lo que necesita `quota` (la saga): leer la cabecera, empezar, soltar o bloquear. */
export type QuotaDeps = Pick<
  QuestionnairesStore,
  'getQuestionnaire' | 'startAnswering' | 'releaseQuestions' | 'blockQuestionnaire'
>;

/** Un cambio del stream, ya con su ítem leído: o la cabecera, o una pregunta. */
type Change<Kind, T> = { kind: Kind; eventName: 'INSERT' | 'MODIFY' | 'REMOVE'; old?: T; new?: T };
export type QuestionnaireChange =
  Change<'questionnaire', QuestionnaireRecord> | Change<'question', QuestionRecord>;

/** Lo que necesita `results`: guardar lo que llega del answerer y cerrar el cuestionario. */
export type ResultsDeps = Pick<
  QuestionnairesStore,
  'recordAnswer' | 'markReadyIfDone' | 'delayQuestion'
>;

export interface QuestionnaireFiles {
  presignUpload(
    key: string,
    size: number,
    format: QuestionnaireFormat,
  ): Promise<UploadTicket['upload']>;
  readFile(key: string): Promise<Uint8Array>;
  /** Guarda el Excel exportado. */
  writeExport(key: string, bytes: Uint8Array): Promise<void>;
  /** La URL de descarga (15 minutos), con el nombre con el que se guardará. */
  presignDownload(key: string, fileName: string): Promise<{ url: string; expiresAt: string }>;
}
