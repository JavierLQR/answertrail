// Los tipos del historial (fase 4): las entradas, quién actúa y lo que guarda la tabla. audit solo
// escucha el bus: nadie le llama para escribir.
/** Una entrada: un evento auditable de una empresa, tal como llegó. */
export type AuditRecord = {
  companyId: string;
  eventId: string;
  occurredAt: string;
  /** Uno de AUDITED_EVENTS al escribir; al leer, también uno que esta versión ya no conoce. */
  type: string;
  actorId: string | null;
  correlationId: string;
  data: Record<string, unknown>;
};

/** Quién actúa: una persona (su userId) o una llave (`key:<keyId>`), con su nombre. */
export type Actor = {
  companyId: string;
  actorId: string;
  name: string;
  kind: 'person' | 'key';
};

export type AuditStore = {
  /** Guarda la entrada una sola vez (su clave lleva el eventId). false si ya estaba. */
  saveEntry(record: AuditRecord): Promise<boolean>;
  /** Guarda o refresca un nombre. */
  saveActor(actor: Actor): Promise<void>;
  /** Del más nuevo al más viejo, de 25 en 25. `cursor` es el de la página anterior. */
  listEntries(
    companyId: string,
    cursor?: string,
  ): Promise<{ items: AuditRecord[]; nextCursor: string | null }>;
  /** Los nombres que se conocen en la empresa (personas y llaves). */
  listActors(companyId: string): Promise<Actor[]>;
};
