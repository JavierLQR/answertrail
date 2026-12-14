// Contratos de las llaves de API (solo admin): un sistema de la empresa las cambia por un JWT
// `system` en POST /auth/token.
import { z } from 'zod';

export const ApiKeyId = z.string().regex(/^k_[0-9A-HJKMNP-TV-Z]{26}$/, 'No es el id de una llave');
export type ApiKeyId = z.infer<typeof ApiKeyId>;

/** POST /keys: un nombre para reconocerla ("ERP", "Integración de compras"). */
export const CreateKeyBody = z.object({ name: z.string().trim().min(1).max(60) });
export type CreateKeyBody = z.infer<typeof CreateKeyBody>;

/** Una llave como se lista: sin el secreto, solo su principio para reconocerla (`at_ab12…`). */
export const ApiKeyView = z.object({
  keyId: ApiKeyId,
  name: z.string(),
  prefix: z.string(),
  createdAt: z.iso.datetime(),
  /** El nombre de quien la creó (null en las creadas antes de guardarlo). */
  createdBy: z.string().nullable(),
});
export type ApiKeyView = z.infer<typeof ApiKeyView>;

/** La respuesta de POST /keys: la única vez que se ve el secreto. */
export const CreatedApiKey = ApiKeyView.extend({ secret: z.string() });
export type CreatedApiKey = z.infer<typeof CreatedApiKey>;

/** GET /keys. */
export const ApiKeyList = z.object({ items: z.array(ApiKeyView) });
export type ApiKeyList = z.infer<typeof ApiKeyList>;
