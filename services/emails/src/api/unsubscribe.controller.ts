import { logger } from '@answertrail/lambda';
import { Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';

import { confirmUnsubscribe, showUnsubscribe } from '../domain/unsubscribe';
import { getDeps } from './deps';

/** Lo que se usa de la respuesta de Express: el código y la cabecera de una página HTML. */
type PageResponse = {
  status(code: number): PageResponse;
  setHeader(name: string, value: string): PageResponse;
};

/** Responde una página: HTML, que no se puede meter en un iframe de otra web. */
function render(res: PageResponse, page: { status: number; html: string; error?: unknown }) {
  if (page.error) logger.error('No se pudo atender una baja', { error: page.error });
  res
    .status(page.status)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .setHeader('X-Frame-Options', 'DENY')
    .setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  return page.html;
}

/**
 * La baja de los correos opcionales, sin sesión: la protege la firma del token. Responde páginas
 * HTML, no JSON: se abre desde un correo.
 */
@Controller('emails')
export class UnsubscribeController {
  @Get('unsubscribe')
  async show(
    @Query('token') token: string | undefined,
    @Res({ passthrough: true }) res: PageResponse,
  ): Promise<string> {
    return render(res, await showUnsubscribe(token ?? '', await getDeps()));
  }

  /** También la baja de un clic (RFC 8058): el cliente de correo manda un POST a la misma URL. */
  @Post('unsubscribe')
  @HttpCode(200)
  async confirm(
    @Query('token') token: string | undefined,
    @Res({ passthrough: true }) res: PageResponse,
  ): Promise<string> {
    return render(res, await confirmUnsubscribe(token ?? '', await getDeps()));
  }
}
