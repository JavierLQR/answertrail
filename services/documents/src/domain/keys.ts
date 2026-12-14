import { DocumentId } from '@answertrail/contracts';

import type { DocumentRef } from './types';

/** Dónde vive cada archivo de un documento en S3. Lo de una empresa es un prefijo. */
export function documentFiles({ companyId, documentId }: DocumentRef) {
  const folder = `companies/${companyId}/documents/${documentId}`;
  return { original: `${folder}/original.pdf`, text: `${folder}/text.json` };
}

// La empresa no se valida aquí: la clave la firmó la API con la empresa de la sesión.
const ORIGINAL = /^companies\/([^/]+)\/documents\/([^/]+)\/original\.pdf$/;

/** De qué documento es la clave de un aviso de S3. undefined si no es un original.pdf nuestro. */
export function parseDocumentKey(key: string): DocumentRef | undefined {
  let decoded: string;
  try {
    // S3 manda la clave codificada como en una URL, con los espacios como "+".
    decoded = decodeURIComponent(key.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
  const [, companyId, documentId] = ORIGINAL.exec(decoded) ?? [];
  if (!companyId || !DocumentId.safeParse(documentId).success) return undefined;
  return { companyId, documentId: documentId! };
}
