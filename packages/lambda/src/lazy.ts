/**
 * Crea algo caro (las dependencias de una API, una clave de SSM…) una sola vez por contenedor de
 * Lambda, y lo comparte: dos peticiones a la vez esperan la misma promesa. Si falla, no se queda
 * guardado el fallo: la siguiente llamada lo vuelve a intentar.
 */
export function lazy<T>(build: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => {
    if (!value) {
      value = build();
      value.catch(() => (value = undefined));
    }
    return value;
  };
}
