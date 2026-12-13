import { Role } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';
import { importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

/** Quién hace la petición: lo que viaja dentro del JWT. */
export type Principal = { userId: string; companyId: string; role: Role };
export type Verify = (token: string) => Promise<Principal>;

/** El JWT de acceso dura 15 minutos; después, la web lo renueva con el refresh. */
export const ACCESS_TOKEN_TTL_SECONDS = 900;

type Key = Awaited<ReturnType<typeof importSPKI>>;

const ALGORITHM = 'ES256';
const ISSUER = 'answertrail';
const AUDIENCE = 'answertrail';

const Claims = z.object({ sub: z.string(), companyId: z.string(), role: Role });

/** Firma JWT con la clave privada. Solo `accounts` la tiene, así que solo él emite sesiones. */
export function createAccessTokenSigner(
  privateKeyPem: string,
): (principal: Principal) => Promise<string> {
  // La clave se importa la primera vez que hace falta, no al crear el firmador.
  let key: Promise<Key> | undefined;
  return async ({ userId, companyId, role }) => {
    key ??= importPKCS8(privateKeyPem, ALGORITHM);
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ companyId, role })
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + ACCESS_TOKEN_TTL_SECONDS)
      .sign(await key);
  };
}

/**
 * Verifica JWT con la clave pública: la tienen todos los servicios, que pueden comprobar sesiones
 * pero no fabricarlas. Cualquier fallo (firma, caducidad, emisor, audiencia, algoritmo o claims)
 * es un 401.
 */
export function createAccessTokenVerifier(publicKeyPem: string): Verify {
  let key: Promise<Key> | undefined;
  return async (token) => {
    // Una clave mal configurada no es culpa del usuario: ese error sale tal cual (500).
    key ??= importSPKI(publicKeyPem, ALGORITHM);
    const publicKey = await key;
    try {
      const { payload } = await jwtVerify(token, publicKey, {
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      const claims = Claims.parse(payload);
      return { userId: claims.sub, companyId: claims.companyId, role: claims.role };
    } catch {
      throw new HttpError(401, 'invalid-token', 'La sesión no es válida');
    }
  };
}
