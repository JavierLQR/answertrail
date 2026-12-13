// Contratos de la API de documentos: los usan la API (para validar) y la web (para enviar y leer).
import { z } from 'zod';

/** El tamaño máximo de un PDF. Lo comprueban la API, la web y la política de la subida a S3. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

/** `d_` más un ULID, que se ordena por fecha: así la lista sale de la más nueva a la más vieja. */
export const DocumentId = z
  .string()
  .regex(/^d_[0-9A-HJKMNP-TV-Z]{26}$/, 'id de documento no válido');
export type DocumentId = z.infer<typeof DocumentId>;

/** PENDING (esperando el archivo) → EXTRACTING (leyendo) → INDEXING → READY o FAILED. */
export const DocumentStatus = z.enum(['PENDING', 'EXTRACTING', 'INDEXING', 'READY', 'FAILED']);
export type DocumentStatus = z.infer<typeof DocumentStatus>;

/** Un documento, tal como lo ve la web. */
export const DocumentView = z.object({
  id: DocumentId,
  fileName: z.string(),
  size: z.number().int(),
  status: DocumentStatus,
  pages: z.number().int().nullable(),
  failureReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type DocumentView = z.infer<typeof DocumentView>;

/** Una página de GET /documents. Con `nextCursor`, la siguiente se pide con ?cursor=. */
export const DocumentList = z.object({
  items: z.array(DocumentView),
  nextCursor: DocumentId.nullable(),
});
export type DocumentList = z.infer<typeof DocumentList>;

export const ListDocumentsQuery = z.object({ cursor: DocumentId.optional() });
export type ListDocumentsQuery = z.infer<typeof ListDocumentsQuery>;

/** Lo que manda la web a POST /documents/uploads antes de subir el PDF. */
export const CreateUploadBody = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/\.pdf$/i, 'solo se aceptan PDF'),
  size: z.number().int().min(1).max(MAX_DOCUMENT_BYTES),
});
export type CreateUploadBody = z.infer<typeof CreateUploadBody>;

/**
 * La respuesta de POST /documents/uploads: el documento (en PENDING) y el permiso para subir su PDF
 * directo a S3, con un POST de formulario a `url` con estos `fields` y el archivo al final.
 */
export const UploadTicket = z.object({
  document: DocumentView,
  upload: z.object({
    url: z.url(),
    fields: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  }),
});
export type UploadTicket = z.infer<typeof UploadTicket>;
