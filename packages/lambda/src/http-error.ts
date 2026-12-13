/**
 * Un error que ya sabe cómo responder por HTTP. La lógica de negocio lo lanza sin saber nada de
 * Nest, y el filtro de excepciones lo convierte en `{ code, message }` con su status.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
