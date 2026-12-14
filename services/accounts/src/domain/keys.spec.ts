import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { ana, fakeDepsWithAna } from './fake-deps';
import { hashToken } from './hash';
import { createKey, deleteKey, exchangeKey, listKeys } from './keys';

const admin: Principal = { userId: 'u_1', companyId: 'acme', role: 'admin' };
const otherAdmin: Principal = { userId: 'u_9', companyId: 'globex', role: 'admin' };
// Lo que daría randomBytes(32) en base64url: 43 caracteres.
const RANDOM = 'ab12cd34ef56gh78ij90kl12mn34op56qr78st90uvw';

function deps() {
  const d = fakeDepsWithAna({ newToken: () => RANDOM });
  d.state.users.set('globex#u_9', {
    companyId: 'globex',
    userId: 'u_9',
    email: 'gus@globex.com',
    name: 'Gus',
    role: 'admin',
  });
  d.state.companies.set('globex', 'Globex');
  return d;
}

describe('las llaves de API', () => {
  it('crear: el secreto (at_…) se enseña una vez; se guarda solo su huella y su principio', async () => {
    const d = deps();
    const created = await createKey(admin, { name: 'ERP' }, d);
    expect(created).toEqual({
      keyId: expect.stringMatching(/^k_/),
      name: 'ERP',
      prefix: 'at_ab12…',
      createdAt: new Date(1_000_000_000).toISOString(),
      createdBy: 'Ana',
      secret: `at_${RANDOM}`,
    });
    // En la "tabla" no queda el secreto: solo su sha256.
    const saved = JSON.stringify([...d.state.keys.values(), ...d.state.keyHashes.entries()]);
    expect(saved).not.toContain(RANDOM);
    expect(d.state.keyHashes.get(hashToken(created.secret))).toEqual({
      companyId: 'acme',
      keyId: created.keyId,
    });
    // Listarlas nunca devuelve el secreto ni la huella.
    await expect(listKeys(admin, d)).resolves.toEqual({
      items: [
        {
          keyId: created.keyId,
          name: 'ERP',
          prefix: 'at_ab12…',
          createdAt: created.createdAt,
          createdBy: 'Ana',
        },
      ],
    });
  });

  it('POST /auth/token: la llave se cambia por un JWT system de 15 minutos de su empresa', async () => {
    const d = deps();
    const { keyId, secret } = await createKey(admin, { name: 'ERP' }, d);
    await expect(exchangeKey(secret, d)).resolves.toEqual({
      accessToken: `signed:key:${keyId}:acme:system`,
      expiresIn: 900,
    });
  });

  it('una llave que no existe, mal formada o ninguna: 401 invalid-api-key', async () => {
    const d = deps();
    for (const apiKey of [`at_${'x'.repeat(43)}`, 'cualquier-cosa', '', undefined]) {
      await expect(exchangeKey(apiKey, d), String(apiKey)).rejects.toMatchObject({
        status: 401,
        code: 'invalid-api-key',
      });
    }
  });

  it('un admin quitado o rebajado no crea, ni lista, ni borra llaves con su JWT viejo: 403', async () => {
    const d = deps();
    const { keyId } = await createKey(admin, { name: 'ERP' }, d);
    for (const caller of [
      { userId: 'u_gone', companyId: 'acme', role: 'admin' as const },
      { userId: 'u_1', companyId: 'acme', role: 'admin' as const },
    ]) {
      if (caller.userId === 'u_1') d.state.users.set('acme#u_1', { ...ana, role: 'member' });
      for (const action of [
        () => createKey(caller, { name: 'Puerta trasera' }, d),
        () => listKeys(caller, d),
        () => deleteKey(caller, keyId, d),
      ]) {
        await expect(action(), caller.userId).rejects.toMatchObject({
          status: 403,
          code: 'forbidden',
        });
      }
    }
    expect(d.state.keys.size).toBe(1);
  });

  it('fase 4: la llave guarda quién la creó (su id), y borrarla apunta quién la borró', async () => {
    const deps = fakeDepsWithAna();
    const { keyId } = await createKey(admin, { name: 'ERP' }, deps);
    expect(deps.state.keys.get(`acme#${keyId}`)).toMatchObject({
      createdBy: 'Ana',
      createdById: 'u_1',
    });
    await deleteKey(admin, keyId, deps);
    expect(deps.state.deletedBy.get(`key#${keyId}`)).toBe('u_1');
  });

  it('borrar: la llave deja de servir; otra empresa no puede borrarla (404) ni verla', async () => {
    const d = deps();
    const { keyId, secret } = await createKey(admin, { name: 'ERP' }, d);
    await expect(listKeys(otherAdmin, d)).resolves.toEqual({ items: [] });
    await expect(deleteKey(otherAdmin, keyId, d)).rejects.toMatchObject({
      status: 404,
      code: 'key-not-found',
    });
    await expect(exchangeKey(secret, d)).resolves.toMatchObject({ expiresIn: 900 });

    await deleteKey(admin, keyId, d);
    await expect(exchangeKey(secret, d)).rejects.toMatchObject({ code: 'invalid-api-key' });
    await expect(listKeys(admin, d)).resolves.toEqual({ items: [] });
    await expect(deleteKey(admin, keyId, d)).rejects.toMatchObject({ code: 'key-not-found' });
  });
});
