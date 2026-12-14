// La única puerta de la web a la API. Manda las cookies, valida las respuestas con los contratos y,
// si la sesión caducó (401), la renueva sola una vez y repite la petición.
import { ErrorResponse } from '@answertrail/contracts';
import type { z } from 'zod';

// En next dev, /api pasa por el proxy de Next hasta el API Gateway (ver next.config.ts).
const API_BASE = '/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

/** No hay sesión, o no se pudo renovar: hay que volver a entrar. */
export class UnauthorizedError extends ApiError {
  constructor(code = 'unauthorized') {
    super(401, code);
    this.name = 'UnauthorizedError';
  }
}

type Options<T> = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  schema?: z.ZodType<T>;
};

// El refresh token sirve una sola vez. Si varias peticiones reciben 401 a la vez, todas esperan el
// mismo refresco: con dos refrescos, el segundo usaría un token ya gastado y cerraría la sesión.
let refreshing: Promise<boolean> | null = null;

const refresh = () =>
  fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then((response) => response.ok)
    .catch(() => false);

// Entre pestañas no hay variable compartida: navigator.locks las pone en fila, y la segunda refresca
// con la cookie nueva que dejó la primera. Sin locks (http que no sea localhost) queda solo lo de arriba.
const refreshInTurn = async (): Promise<boolean> =>
  'locks' in navigator ? navigator.locks.request('answertrail-refresh', refresh) : refresh();

function refreshOnce(): Promise<boolean> {
  refreshing ??= refreshInTurn().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

function send(path: string, options: Options<unknown>): Promise<Response> {
  const hasBody = options.body !== undefined;
  return fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: hasBody ? { 'content-type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });
}

async function toError(response: Response): Promise<ApiError> {
  const body = ErrorResponse.safeParse(await response.json().catch(() => null));
  const code = body.success ? body.data.code : `http-${response.status}`;
  return response.status === 401
    ? new UnauthorizedError(code)
    : new ApiError(response.status, code);
}

/**
 * Llama a la API. Con `schema`, valida y devuelve el cuerpo; sin él, no devuelve nada. Las rutas
 * /auth/* nunca disparan un refresco: son las que crean o renuevan la sesión.
 */
export async function api<T = void>(path: string, options: Options<T> = {}): Promise<T> {
  let response = await send(path, options);
  if (response.status === 401 && !path.startsWith('/auth/')) {
    if (!(await refreshOnce())) throw new UnauthorizedError();
    response = await send(path, options);
  }
  if (!response.ok) throw await toError(response);
  return (options.schema ? options.schema.parse(await response.json()) : undefined) as T;
}
