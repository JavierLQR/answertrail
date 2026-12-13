import type { DocumentRef } from './types';

/** Dónde vive cada archivo de un documento en S3. Lo de una empresa es un prefijo. */
export function documentFiles({ companyId, documentId }: DocumentRef) {
  const folder = `companies/${companyId}/documents/${documentId}`;
  return { original: `${folder}/original.pdf`, text: `${folder}/text.json` };
}
