import 'reflect-metadata';

import type { RequestListener } from 'node:http';
import serverlessExpress from '@codegenie/serverless-express';
import type { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Handler } from 'aws-lambda';

import { withFullPath } from './full-path';
import { HttpExceptionFilter } from './http-exception.filter';

type ApiHandler = Handler<APIGatewayProxyEvent, APIGatewayProxyResult>;

/**
 * Convierte un módulo de Nest en el handler de una Lambda detrás de API Gateway. Nest arranca una
 * sola vez por contenedor y se reutiliza mientras el contenedor siga vivo. Uso, en el handler de
 * cada servicio: `export const handler = createNestHandler(AppModule)`. Con `rawBody`, cada
 * petición lleva también su cuerpo tal cual llegó (`request.rawBody`), para comprobar una firma.
 */
export function createNestHandler(
  module: Type<unknown>,
  options: { rawBody?: boolean } = {},
): ApiHandler {
  let server: ApiHandler | undefined;
  return async (event, context) => {
    if (!server) {
      // Solo JSON: Nest acepta también formularios por defecto, y un formulario lo puede enviar
      // cualquier web sin permiso (así se haría login CSRF con el token de otra persona).
      const app = await NestFactory.create<NestExpressApplication>(module, {
        logger: ['error', 'warn'],
        bodyParser: false,
        rawBody: options.rawBody,
      });
      app.useBodyParser('json');
      app.useGlobalFilters(new HttpExceptionFilter());
      await app.init();
      // El adaptador traduce el evento de API Gateway a una petición HTTP normal para Nest.
      server = serverlessExpress<APIGatewayProxyEvent, APIGatewayProxyResult>({
        app: app.getHttpAdapter().getInstance() as RequestListener,
      });
    }
    return server(withFullPath(event), context, () => undefined) as Promise<APIGatewayProxyResult>;
  };
}
