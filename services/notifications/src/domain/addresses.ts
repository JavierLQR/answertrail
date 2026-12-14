// Las direcciones a las que nunca se envía un webhook: las que no salen a internet. Sin esto, una
// empresa podría poner como URL los metadatos de AWS (169.254.169.254) o un servicio interno, y el
// sender haría la petición por ella (SSRF).
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "esta red"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local: los metadatos de AWS
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // pruebas de red
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservadas y broadcast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96], // sin especificar, loopback y las "compatibles con IPv4" (::a9fe:a9fe)
  ['64:ff9b::', 96], // NAT64: dentro va una IPv4 cualquiera
  ['64:ff9b:1::', 48], // NAT64 de uso local
  ['100::', 64], // descarte
  ['2001::', 32], // Teredo: lleva una IPv4 dentro
  ['2002::', 16], // 6to4: lleva una IPv4 dentro (2002:a9fe:a9fe:: = 169.254.169.254)
  ['fc00::', 7], // privadas (también los metadatos de AWS en IPv6, fd00:ec2::254)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local, en desuso pero privada
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/**
 * ¿Es una dirección privada o reservada? Las IPv4 escritas como IPv6 (::ffff:10.0.0.1) se
 * comprueban como IPv4. Lo que no es una IP cuenta como privada: mejor no enviar que adivinar.
 */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return true;
  return blocked.check(address, version === 4 ? 'ipv4' : 'ipv6');
}

/** El nombre de un host sin el punto final de un nombre absoluto ("localhost." es localhost). */
export const bareHost = (host: string) => host.toLowerCase().replace(/\.$/, '');

/** ¿Es un dominio de LocalStack? Resuelven a 127.0.0.1 o al contenedor: solo valen en dev. */
export function isLocalstackHost(host: string): boolean {
  const name = bareHost(host);
  return name === 'localstack.cloud' || name.endsWith('.localstack.cloud');
}

/**
 * ¿Se puede enviar el aviso de la URL con este `host` a esta dirección (a la que resolvió)? A una
 * pública, sí; a una privada, solo si es un dominio de LocalStack y estamos en dev.
 */
export function addressAllowed(host: string, address: string, allowLocal: boolean): boolean {
  return !isPrivateAddress(address) || (allowLocal && isLocalstackHost(host));
}
