// La subida directa a S3 de las páginas que suben archivos (documentos y cuestionarios): comprobar el
// archivo, pedir el permiso a la API, subirlo con su porcentaje y, si S3 falla, borrar lo recién creado
// (así no queda una fila "en cola" que nunca recibirá su archivo; si tampoco se puede, el TTL la borra).
// Si al borrarlo resulta que el archivo sí llegó (S3 lo guardó aunque el navegador viera un error),
// la subida fue bien.
import type { UploadTicket } from '@answertrail/contracts';

type Upload = UploadTicket['upload'];

export type DirectUploadSteps = {
  /** null si vale; si no, el motivo para la persona. */
  check(file: { name: string; size: number }): string | null;
  create(body: { fileName: string; size: number }): Promise<{ id: string; upload: Upload }>;
  uploadToS3(upload: Upload, file: File, onProgress: (percent: number) => void): Promise<void>;
  /** true si lo borró; false si no hacía falta, porque el archivo ya había llegado. */
  remove(id: string): Promise<boolean>;
};

/** Sube el archivo y devuelve el id de lo creado. */
export async function directUpload(
  file: File,
  steps: DirectUploadSteps,
  onProgress: (percent: number) => void,
): Promise<string> {
  const problem = steps.check(file);
  if (problem) throw new Error(problem);
  const { id, upload } = await steps.create({ fileName: file.name, size: file.size });
  onProgress(0);
  try {
    await steps.uploadToS3(upload, file, onProgress);
  } catch (error) {
    const removed = await steps.remove(id).catch(() => true);
    if (!removed) return id;
    throw error;
  }
  return id;
}

/**
 * Sube el archivo directo a S3 con el permiso (un POST de formulario) y avisa del porcentaje. Va con
 * XMLHttpRequest porque fetch no informa del progreso de la subida.
 */
export function uploadToS3(
  upload: UploadTicket['upload'],
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [field, value] of Object.entries(upload.fields)) form.append(field, value);
    form.append('file', file); // S3 exige el archivo al final del formulario
    const request = new XMLHttpRequest();
    request.open('POST', upload.url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    const failed = () => reject(new Error('No se pudo subir el archivo. Inténtalo de nuevo.'));
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.send(form);
  });
}
