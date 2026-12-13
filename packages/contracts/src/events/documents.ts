// Los eventos de documents: lo que lleva `data` en el sobre de cada uno.
import { z } from 'zod';

import { DocumentId } from '../http/documents';

/** El texto del PDF ya está en S3 (`textKey`, un text.json): answering lo indexa. */
export const DocumentTextExtracted = z.object({
  documentId: DocumentId,
  fileName: z.string(),
  textKey: z.string(),
  pages: z.number().int().positive(),
});

/** El documento ya no existe: answering borra sus vectores. */
export const DocumentDeleted = z.object({ documentId: DocumentId });

/** El documento falló al leerlo o al indexarlo, con el motivo para enseñarlo. */
export const DocumentFailed = z.object({
  documentId: DocumentId,
  stage: z.enum(['extraction', 'indexing']),
  reason: z.string(),
});

/** El formato de text.json: la página 1 es `pages[0]`. */
export const DocumentText = z.object({ pages: z.array(z.string()) });
export type DocumentText = z.infer<typeof DocumentText>;
