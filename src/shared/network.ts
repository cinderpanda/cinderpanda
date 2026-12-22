// Which addresses are inside the user's home network or on this PC. Used for cloud providers and
// for Cinderpanda's browser. (Not for the window: it needs Node.)
import { BlockList, isIP } from 'node:net';

const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');

export function isPrivateIp(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const kind = isIP(ip);
  if (!kind) return true; // not an address at all: better not
  if (kind === 4) return PRIVATE.check(ip, 'ipv4');
  // IPv4 can hide inside IPv6, in several spellings. The URL parser writes all of them the same way.
  const plain = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const inner = /^(?:::ffff:(?:0:)?|64:ff9b::)(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/.exec(plain);
  if (inner) { const [hi, lo] = [parseInt(inner[1] ?? '0', 16), parseInt(inner[2], 16)]; return PRIVATE.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4'); }
  if (/^(::ffff:|64:ff9b:|2002:|::[0-9a-f]+:[0-9a-f]+$)/.test(plain)) return true; // other wrappers have no good use here
  return PRIVATE.check(ip, 'ipv6');
}
