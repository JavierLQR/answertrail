import type { APIGatewayProxyEvent } from 'aws-lambda';

/**
 * serverless-express arma la ruta con `pathParameters.proxy` cuando existe. Con un {proxy+} en la
 * raíz da igual, pero nuestras rutas cuelgan de un prefijo (/auth/{proxy+}): para POST /auth/refresh
 * llega proxy = "refresh", y Nest vería "/refresh". Aquí el proxy pasa a ser la ruta completa.
 */
export function withFullPath(event: APIGatewayProxyEvent): APIGatewayProxyEvent {
  if (!event.pathParameters?.proxy) return event;
  return {
    ...event,
    pathParameters: { ...event.pathParameters, proxy: event.path.replace(/^\//, '') },
  };
}
