import { ApiError } from './api';

// Los errores de la API (y los de validación) llevan un código para el programa; a la persona, un
// texto. Los nuestros (checkFile, la subida a S3) ya vienen escritos para ella.
export const friendlyError = (error: Error, fallback: string) =>
  error instanceof ApiError || error.name === 'ZodError' ? fallback : error.message;
