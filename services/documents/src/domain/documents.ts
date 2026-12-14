// La lógica de la API de documentos: subir, listar, ver y borrar. No sabe nada de AWS ni de Nest.
// La empresa sale siempre de la sesión: el documento de otra empresa no se encuentra (404).
import type { Principal } from '@answertrail/auth';
import type {
  CreateUploadBody,
  DocumentList,
  DocumentView,
  UploadTicket,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { documentFiles } from './keys';
import type { DocumentRecord, DocumentRef, DocumentsDeps } from './types';

/** Si el PDF no llega en un día, el TTL borra el documento. */
const PENDING_TTL_SECONDS = 24 * 60 * 60;

/** Crea el documento en PENDING y devuelve el permiso para subir su PDF directo a S3. */
export async function startUpload(
  user: Principal,
  body: CreateUploadBody,
  deps: DocumentsDeps,
): Promise<UploadTicket> {
  // Bajar de plan no borra nada: solo no deja subir más mientras se esté en el límite o por encima.
  // ponytail: dos subidas en el mismo instante pueden pasar las dos (un documento de más); un
  // contador en la misma transacción lo cerraría si llega a importar.
  const limit = await deps.getDocumentLimit(user.companyId);
  if (limit !== null && (await deps.countDocuments(user.companyId)) >= limit) {
    throw new HttpError(
      409,
      'document-limit',
      `Tu plan permite ${limit} documentos: borra alguno o cambia de plan`,
    );
  }
  const now = deps.now();
  const record: DocumentRecord = {
    companyId: user.companyId,
    documentId: deps.newDocumentId(),
    fileName: body.fileName,
    size: body.size,
    status: 'PENDING',
    uploadedBy: user.userId,
    correlationId: deps.newCorrelationId(),
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + PENDING_TTL_SECONDS,
  };
  await deps.createDocument(record);
  const upload = await deps.presignUpload(documentFiles(record).original, body.size);
  return { document: toView(record), upload };
}

export async function listDocuments(
  user: Principal,
  cursor: string | undefined,
  deps: DocumentsDeps,
): Promise<DocumentList> {
  const { items, nextCursor } = await deps.listDocuments(user.companyId, cursor);
  return { items: items.map(toView), nextCursor };
}

export async function getDocument(
  user: Principal,
  documentId: string,
  deps: DocumentsDeps,
): Promise<DocumentView> {
  const record = await deps.getDocument(refOf(user, documentId));
  if (!record) throw notFound();
  return toView(record);
}

/** Borra el documento y, después, su PDF y su texto. */
export async function deleteDocument(
  user: Principal,
  documentId: string,
  deps: DocumentsDeps,
): Promise<void> {
  const ref = refOf(user, documentId);
  if (!(await deps.removeDocument(ref, user.userId))) throw notFound();
  const { original, text } = documentFiles(ref);
  // ponytail: si esto falla, el ítem ya no está y quedan dos archivos huérfanos en S3; una regla
  // de ciclo de vida o un barrido los limpiaría si llega a pasar.
  await deps.removeFiles([original, text]);
}

const refOf = (user: Principal, documentId: string): DocumentRef => ({
  companyId: user.companyId,
  documentId,
});

const notFound = () => new HttpError(404, 'document-not-found', 'No existe ese documento');

function toView(record: DocumentRecord): DocumentView {
  return {
    id: record.documentId,
    fileName: record.fileName,
    size: record.size,
    status: record.status,
    pages: record.pages ?? null,
    failureReason: record.failureReason ?? null,
    createdAt: record.createdAt,
  };
}
