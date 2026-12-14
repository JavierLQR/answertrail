import { describe, expect, it } from 'vitest';

import {
  confirmUnsubscribe,
  showUnsubscribe,
  signUnsubscribe,
  type UnsubscribeDeps,
  verifyUnsubscribe,
} from './unsubscribe';

const SECRET = 'un-secreto-de-prueba-para-las-bajas';

function fakeUnsubscribeDeps(contacts = new Set(['acme#u_2'])) {
  const unsubscribed: [string, string, string][] = [];
  const deps: UnsubscribeDeps = {
    secret: async () => SECRET,
    unsubscribe: async (companyId, userId, at) => {
      if (!contacts.has(`${companyId}#${userId}`)) return false;
      unsubscribed.push([companyId, userId, at]);
      return true;
    },
    now: () => new Date('2026-12-13T10:00:00.000Z'),
  };
  return { deps, unsubscribed };
}

describe('la baja de los correos opcionales', () => {
  it('el token lleva la empresa y la persona, firmados: solo vale con nuestro secreto', () => {
    const token = signUnsubscribe('acme', 'u_2', SECRET);
    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(verifyUnsubscribe(token, SECRET)).toEqual({ companyId: 'acme', userId: 'u_2' });
    expect(verifyUnsubscribe(token, 'otro-secreto')).toBeNull();
  });

  it('uno manipulado (otra persona con la firma vieja), roto o con partes de más: no vale', () => {
    const token = signUnsubscribe('acme', 'u_2', SECRET);
    const [, signature] = token.split('.');
    const other = Buffer.from(JSON.stringify(['acme', 'u_3'])).toString('base64url');
    for (const bad of [
      `${other}.${signature}`,
      'basura',
      '',
      `${token}.x`,
      `${token.slice(0, -2)}`,
    ]) {
      expect(verifyUnsubscribe(bad, SECRET), bad).toBeNull();
    }
  });

  it('GET: una página con el botón para confirmar (un antivirus que abre el enlace no da de baja)', async () => {
    const { deps, unsubscribed } = fakeUnsubscribeDeps();
    const page = await showUnsubscribe(signUnsubscribe('acme', 'u_2', SECRET), deps);
    expect(page.status).toBe(200);
    expect(page.html).toContain('<form method="post">');
    expect(unsubscribed).toEqual([]);
    const bad = await showUnsubscribe('basura', deps);
    expect(bad.status).toBe(400);
    expect(bad.html).toContain('no es válido');
  });

  it('POST: da de baja a esa persona de esa empresa, y lo dice', async () => {
    const { deps, unsubscribed } = fakeUnsubscribeDeps();
    const page = await confirmUnsubscribe(signUnsubscribe('acme', 'u_2', SECRET), deps);
    expect(page.status).toBe(200);
    expect(page.html).toContain('Listo');
    expect(unsubscribed).toEqual([['acme', 'u_2', '2026-12-13T10:00:00.000Z']]);
  });

  it('POST con un token falso: 400, y nadie se da de baja', async () => {
    const { deps, unsubscribed } = fakeUnsubscribeDeps();
    const forged = `${Buffer.from(JSON.stringify(['acme', 'u_2'])).toString('base64url')}.AAAA`;
    expect((await confirmUnsubscribe(forged, deps)).status).toBe(400);
    expect(unsubscribed).toEqual([]);
  });

  it('POST de alguien que ya no está en la empresa: también "Listo" (no hay nada que enviarle)', async () => {
    const { deps } = fakeUnsubscribeDeps(new Set());
    const page = await confirmUnsubscribe(signUnsubscribe('acme', 'u_2', SECRET), deps);
    expect(page.status).toBe(200);
    expect(page.html).toContain('Listo');
  });

  it('si el secreto o la tabla fallan: 503 y una página que lo dice (no un JSON)', async () => {
    const { deps } = fakeUnsubscribeDeps();
    deps.unsubscribe = async () => {
      throw new Error('DynamoDB caído');
    };
    const page = await confirmUnsubscribe(signUnsubscribe('acme', 'u_2', SECRET), deps);
    expect(page.status).toBe(503);
    expect(page.html).toContain('Inténtalo de nuevo en un rato');
  });

  it('un token que ni tiene forma de token no lee el secreto', async () => {
    const { deps } = fakeUnsubscribeDeps();
    let reads = 0;
    deps.secret = async () => {
      reads += 1;
      return SECRET;
    };
    await showUnsubscribe('sin-punto', deps);
    await confirmUnsubscribe('', deps);
    expect(reads).toBe(0);
  });
});
