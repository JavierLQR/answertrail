import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';

import { HttpError } from './http-error';
import { logger } from './logger';

/**
 * Todas las respuestas de error salen con la misma forma: `{ code, message }`.
 * - HttpError (lo lanza la lógica de negocio): su status y su code.
 * - Los errores HTTP de Nest (rutas que no existen, el ZodPipe…): su status y su cuerpo, al que se
 *   le pone un code si no lo trae.
 * - Cualquier otra cosa es un fallo nuestro: 500 sin detalles, y el error completo en los logs.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpError) {
      response.status(error.status).json({ code: error.code, message: error.message });
      return;
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const body = error.getResponse();
      const hasCode = typeof body === 'object' && body !== null && 'code' in body;
      response
        .status(status)
        .json(hasCode ? body : { code: `http-${status}`, message: error.message });
      return;
    }
    logger.error('Error no controlado', { error });
    response.status(500).json({ code: 'internal', message: 'Error interno' });
  }
}
