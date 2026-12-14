// Los eventos de documents: lo que lleva `data` en el sobre de cada uno.
import { z } from 'zod';

import { DocumentId } from '../http/documents';

/** Llegó el PDF y se empieza a leer (la web pasa de "En cola" a "Leyendo"). */
export const DocumentReceived = z.object({
  documentId: DocumentId,
  fileName: z.string().optional(),
});

/** El texto del PDF ya está en S3 (`textKey`, un text.json): answering lo indexa. */
export const DocumentTextExtracted = z.object({
  documentId: DocumentId,
  fileName: z.string(),
  textKey: z.string(),
  pages: z.number().int().positive(),
});

/** El documento ya no existe: answering borra sus vectores. */
export const DocumentDeleted = z.object({
  documentId: DocumentId,
  fileName: z.string().optional(),
});

/** El documento falló al leerlo o al indexarlo, con el motivo para enseñarlo. */
export const DocumentFailed = z.object({
  documentId: DocumentId,
  stage: z.enum(['extraction', 'indexing']),
  reason: z.string(),
  fileName: z.string().optional(),
});

/**
 * Cuánto lleva indexado un documento. Con `waitingUntil`, está esperando a que vuelva la cuota
 * diaria de Gemini, y sigue a esa hora.
 */
export const DocumentIndexingProgress = z.object({
  documentId: DocumentId,
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  waitingUntil: z.iso.datetime().optional(),
});

/** Sus trozos ya están en Pinecone: el documento está listo para responder. */
export const DocumentIndexed = z.object({
  documentId: DocumentId,
  chunks: z.number().int().nonnegative(),
});

/** No se pudo indexar, con el motivo para enseñarlo. */
export const DocumentIndexFailed = z.object({ documentId: DocumentId, reason: z.string() });

/** El formato de text.json: la página 1 es `pages[0]`. */
export const DocumentText = z.object({ pages: z.array(z.string()) });
export type DocumentText = z.infer<typeof DocumentText>;
