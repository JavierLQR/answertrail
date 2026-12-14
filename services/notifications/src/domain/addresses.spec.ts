import { describe, expect, it } from 'vitest';

import { addressAllowed, isPrivateAddress } from './addresses';

describe('isPrivateAddress', () => {
  it('las que no salen a internet: loopback, privadas, link-local (metadatos de AWS), CGNAT…', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fd00:ec2::254',
      'fe80::1',
      '::ffff:10.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::a00:1',
      // Los de transición de IPv6, que llevan una IPv4 dentro o no salen a internet.
      '::a9fe:a9fe',
      'fec0::1',
      '2002:a9fe:a9fe::1',
      '64:ff9b:1::1',
      '2001::1',
      '100::1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it('las públicas pasan', () => {
    for (const ip of [
      '8.8.8.8',
      '172.32.0.1',
      '1.1.1.1',
      '2606:4700:4700::1111',
      '::ffff:8.8.8.8',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('lo que no es una IP cuenta como privada: nunca se envía a algo que no se entiende', () => {
    expect(isPrivateAddress('erp.acme.com')).toBe(true);
  });
});

describe('addressAllowed: a qué dirección se puede enviar el aviso de una URL', () => {
  it('a una pública, sí; a una privada, no', () => {
    expect(addressAllowed('erp.acme.com', '8.8.8.8', false)).toBe(true);
    expect(addressAllowed('erp.acme.com', '10.0.0.8', false)).toBe(false);
    expect(addressAllowed('erp.acme.com', '169.254.169.254', true)).toBe(false);
  });

  it('un dominio de LocalStack resuelve a una privada: vale solo en dev', () => {
    const host = 'abc.lambda-url.us-east-1.localhost.localstack.cloud';
    expect(addressAllowed(host, '172.18.0.2', true)).toBe(true);
    expect(addressAllowed(host, '127.0.0.1', false)).toBe(false);
    // Con el punto final de un nombre absoluto es el mismo dominio.
    expect(addressAllowed(`${host}.`, '172.18.0.2', true)).toBe(true);
  });
});
