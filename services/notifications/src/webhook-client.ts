// El POST de un aviso a la URL de una empresa, con node:http(s) y no con fetch: así se puede mirar
// cada dirección a la que resuelve el dominio justo al conectar (un `lookup` propio). Mirarla antes
// y conectar después dejaría un hueco: el DNS puede cambiar entre medias (DNS rebinding).
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

import type { PostResult } from './domain/sender';

type PostOptions = { timeoutMs: number; allowAddress(address: string): boolean };

class BlockedAddressError extends Error {
  readonly code = 'blocked-address';
}

/**
 * Envía el aviso y dice qué pasó, sin lanzar: un fallo de red es un intento fallido más. Nunca
 * sigue redirecciones (un 3xx vuelve tal cual): si se siguieran, el aviso acabaría en otra URL.
 */
export function postWebhook(
  url: string,
  headers: Record<string, string>,
  body: string,
  options: PostOptions,
): Promise<PostResult> {
  const started = performance.now();
  const done = (status: number | null, error: string | null): PostResult => ({
    status,
    error,
    durationMs: Math.round(performance.now() - started),
  });
  const target = new URL(url);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  // Con una IP en la URL no hay DNS, y Node no llama al lookup: se mira aquí.
  if (isIP(host) && !options.allowAddress(host)) {
    return Promise.resolve(done(null, 'blocked-address'));
  }

  // Resuelve como siempre, pero si alguna dirección no está permitida, no conecta.
  const lookup = ((hostname, lookupOptions, callback) => {
    dnsLookup(hostname, { ...lookupOptions, all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error, '', 0);
      if (addresses.some(({ address }) => !options.allowAddress(address))) {
        return callback(new BlockedAddressError(hostname), '', 0);
      }
      if (lookupOptions.all) return callback(null, addresses as never, 0);
      const [first] = addresses;
      return callback(null, first?.address ?? '', first?.family ?? 4);
    });
  }) as LookupFunction;

  const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const signal = AbortSignal.timeout(options.timeoutMs);
  return new Promise((resolve) => {
    const outgoing = request(
      target,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
        lookup,
        agent: false,
        signal,
      },
      (response) => {
        response.resume(); // el cuerpo no importa: solo el código
        resolve(done(response.statusCode ?? null, null));
      },
    );
    outgoing.on('error', (error: NodeJS.ErrnoException) => {
      if (signal.aborted) return resolve(done(null, 'timeout'));
      resolve(
        done(
          null,
          error instanceof BlockedAddressError ? error.code : (error.code ?? error.message),
        ),
      );
    });
    outgoing.end(body);
  });
}
