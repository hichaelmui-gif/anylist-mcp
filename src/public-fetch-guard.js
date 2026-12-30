import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';

// Recipe URLs come from chat, which can repeat text from any web page. This
// server may run inside a home network, so a recipe fetch must reach only the
// public internet: never this machine, the LAN, a tailnet or other containers.
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(net, bits, 'ipv6');

const MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

export function isPublicAddress(address) {
  const family = isIP(address);
  if (!family) return false;
  if (family === 4) return !blocked.check(address, 'ipv4');
  // An IPv4 address in IPv6 form, dotted or hex, is judged as IPv4.
  const dotted = address.toLowerCase().startsWith('::ffff:') && address.slice(7);
  if (dotted && isIP(dotted) === 4) return !blocked.check(dotted, 'ipv4');
  const hex = MAPPED_IPV4.exec(address);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return !blocked.check([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'), 'ipv4');
  }
  return !blocked.check(address, 'ipv6');
}

function refusal(host) {
  return new Error(`Refusing to fetch from ${host}: it is not a public internet address`);
}

/** Parse a recipe URL, refusing other protocols and literal private addresses. */
export function parsePublicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error(`Not a valid URL: ${raw}`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http and https recipe URLs are supported');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw refusal(host);
  return url;
}

/**
 * A drop-in for dns.lookup in http(s).get. The check runs on the very address
 * that is then connected to, so a name can't resolve differently afterwards.
 */
export function publicLookup(hostname, options, callback) {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return callback(refusal(hostname));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}
