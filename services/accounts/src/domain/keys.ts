// Las llaves de API (solo admin) y su canje por un JWT `system` (POST /auth/token). Un sistema de la
// empresa guarda su llave y, cada 15 minutos como mucho, la cambia por un JWT de corta vida.
import { ACCESS_TOKEN_TTL_SECONDS, type Principal } from '@answertrail/auth';
import type {
  ApiKeyList,
  ApiKeyView,
  CreatedApiKey,
  CreateKeyBody,
  TokenResponse,
} from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';

import { currentAdmin } from './admin';
import { hashToken } from './hash';
import type { Deps, KeyRecord } from './types';

const toView = ({ keyId, name, prefix, createdAt, createdBy }: KeyRecord): ApiKeyView => ({
  keyId,
  name,
  prefix,
  createdAt,
  createdBy,
});

/** GET /keys. */
export async function listKeys(principal: Principal, deps: Deps): Promise<ApiKeyList> {
  await currentAdmin(principal, deps);
  return { items: (await deps.listKeys(principal.companyId)).map(toView) };
}

/**
 * POST /keys: el secreto es "at_" y 32 bytes al azar (base64url). Se devuelve esta única vez; en la
 * tabla solo queda su sha256, así quien lea la tabla no puede usar las llaves.
 */
export async function createKey(
  principal: Principal,
  body: CreateKeyBody,
  deps: Deps,
): Promise<CreatedApiKey> {
  const { user: admin } = await currentAdmin(principal, deps);
  const secret = `at_${deps.newToken()}`;
  const key = await deps.createKey({
    companyId: principal.companyId,
    name: body.name,
    prefix: `${secret.slice(0, 7)}…`,
    hash: hashToken(secret),
    createdAt: new Date(deps.nowSeconds() * 1000).toISOString(),
    createdBy: admin.name,
    createdById: principal.userId,
  });
  return { ...toView(key), secret };
}

/** DELETE /keys/{keyId}: deja de canjearse al momento; un JWT ya emitido vive sus 15 minutos. */
export async function deleteKey(principal: Principal, keyId: string, deps: Deps): Promise<void> {
  await currentAdmin(principal, deps);
  if (!(await deps.deleteKey(principal.companyId, keyId, principal.userId))) {
    throw new HttpError(404, 'key-not-found', 'No hay una llave con ese id en tu empresa');
  }
}

/** POST /auth/token: la llave (cabecera x-api-key) → un JWT `system` de su empresa, sin refresh. */
export async function exchangeKey(apiKey: string | undefined, deps: Deps): Promise<TokenResponse> {
  const found = apiKey?.startsWith('at_') ? await deps.findKey(hashToken(apiKey)) : undefined;
  if (!found) throw new HttpError(401, 'invalid-api-key', 'La llave de API no es válida');
  const accessToken = await deps.signAccessToken({
    userId: `key:${found.keyId}`,
    companyId: found.companyId,
    role: 'system',
  });
  return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}
