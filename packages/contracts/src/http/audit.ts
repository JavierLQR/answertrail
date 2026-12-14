// GET /audit (fase 4): el historial de la empresa, del más nuevo al más viejo.
import { z } from 'zod';

/** Quién lo hizo: una persona o una llave de API (`key:<keyId>`), con su nombre si se conoce. */
export const AuditActor = z.object({
  id: z.string(),
  name: z.string().nullable(),
  kind: z.enum(['person', 'key']),
});
export type AuditActor = z.infer<typeof AuditActor>;

/**
 * Una entrada: qué pasó (el tipo y los datos del evento), cuándo y quién (null: Stripe, el sistema o
 * alguien que no se sabe). El tipo es un texto, no la lista de esta versión: uno que se añada o se
 * retire no rompe la página entera.
 */
export const AuditEntry = z.object({
  id: z.string(),
  type: z.string(),
  occurredAt: z.iso.datetime(),
  actor: AuditActor.nullable(),
  data: z.record(z.string(), z.unknown()),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** Una página del historial: de 25 en 25, con el cursor de la siguiente. */
export const AuditPage = z.object({
  items: z.array(AuditEntry),
  nextCursor: z.string().nullable(),
});
export type AuditPage = z.infer<typeof AuditPage>;

/** El cursor de la página siguiente (el que devolvió la anterior): dónde seguir, nada más. */
export const AuditCursor = z.string().min(1).max(200);
