import type { Interval, Plan, PlanLimits } from '@answertrail/contracts';

/** Lo que trae PlanChanged. */
type PlanChange = {
  plan: Plan;
  interval: Interval | null;
  limits: PlanLimits;
  trialEndsAt: string | null;
};

/** El plan de una empresa y sus créditos (del paquete extra). Sin ficha, free sin créditos. */
export type Account = {
  plan: Plan;
  interval: Interval | null;
  limits: PlanLimits;
  credits: number;
  trialEndsAt: string | null;
};

/** Lo usado en un mes (UTC): preguntas reservadas, tokens de la IA y si ya se avisó del 80 %. */
export type MonthUsage = { questionsUsed: number; tokens: number; warned: boolean };

/** La reserva de un cuestionario: de dónde salió su cupo, o que no lo hubo. */
export type Reservation = {
  status: 'RESERVED' | 'REJECTED';
  questions: number;
  month: string;
  fromMonth?: number;
  fromCredits?: number;
  available?: number;
};

export interface UsageDeps {
  getAccount(companyId: string): Promise<Account>;
  getMonth(companyId: string, month: string): Promise<MonthUsage>;
  getReservation(companyId: string, questionnaireId: string): Promise<Reservation | undefined>;
  /**
   * La reserva, todo o nada: suma `fromMonth` al mes (sin pasar de `monthLimit`), resta
   * `fromCredits` y la apunta. false si el cupo cambió entretanto (otra reserva a la vez). Con
   * `fromMonth` 0 no toca el mes: tras bajar de plan puede estar por encima del límite nuevo.
   */
  commitReservation(input: {
    companyId: string;
    questionnaireId: string;
    month: string;
    questions: number;
    fromMonth: number;
    fromCredits: number;
    monthLimit: number;
  }): Promise<boolean>;
  /** Apunta que no hubo cupo. false si ya estaba reservado (otra entrega a la vez). */
  recordRejection(input: {
    companyId: string;
    questionnaireId: string;
    month: string;
    questions: number;
    available: number;
  }): Promise<boolean>;
  /**
   * Marca el aviso del 80 % si el mes ya llegó a `threshold` y nadie avisó: devuelve lo usado,
   * o null. Mira lo que hay ahora (dos reservas a la vez pueden cruzarlo juntas).
   */
  markWarned(companyId: string, month: string, threshold: number): Promise<number | null>;
  /** El plan que llega de billing; no toca los créditos. */
  /**
   * Aplica un PlanChanged salvo que ya haya uno más nuevo (`planAt`, su occurredAt): un reintento
   * de SQS puede llegar después del cambio siguiente. false si no lo aplicó.
   */
  applyPlan(companyId: string, change: PlanChange, planAt: string): Promise<boolean>;
  /** Suma los créditos de una compra, una vez por eventId: false si ya estaban. */
  addCredits(companyId: string, eventId: string, credits: number): Promise<boolean>;
  addTokens(companyId: string, month: string, tokens: number): Promise<void>;
  addDocument(companyId: string, documentId: string): Promise<void>;
  removeDocument(companyId: string, documentId: string): Promise<void>;
  countDocuments(companyId: string): Promise<number>;
}
