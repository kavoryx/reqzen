const net = require('net');

function normalizeOrigin(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.origin;
  } catch {
    return '';
  }
}

function ipv4Number(address) {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return -1;
  const bytes = parts.map(Number);
  if (bytes.some((part) => part > 255)) return -1;
  return (((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3]) >>> 0;
}

function ipv6Words(address) {
  const dotted = address.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  let source = address;
  if (dotted) {
    const ip = ipv4Number(dotted[2]);
    if (ip < 0) return null;
    source = `${dotted[1]}${[(ip >>> 16).toString(16), (ip & 0xffff).toString(16)].join(':')}`;
  }
  const halves = source.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups = halves.length === 2
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left;
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/i.test(part))) return null;
  return groups.map((part) => Number.parseInt(part, 16));
}

function classifyAddress(value) {
  const address = String(value || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(address) === 6) {
    const words = ipv6Words(address);
    if (words && words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
      const ip = [(words[6] >>> 8), (words[6] & 0xff), (words[7] >>> 8), (words[7] & 0xff)].join('.');
      return classifyAddress(ip);
    }
  }
  if (net.isIP(address) === 4) {
    const ip = ipv4Number(address);
    const inRange = (first, last) => ip >= ipv4Number(first) && ip <= ipv4Number(last);
    if (inRange('0.0.0.0', '0.255.255.255')) return 'unspecified';
    if (inRange('127.0.0.0', '127.255.255.255')) return 'loopback';
    if (inRange('10.0.0.0', '10.255.255.255')
      || inRange('100.64.0.0', '100.127.255.255')
      || inRange('172.16.0.0', '172.31.255.255')
      || inRange('192.168.0.0', '192.168.255.255')) return 'private';
    if (inRange('169.254.0.0', '169.254.255.255')
      || inRange('169.254.169.254', '169.254.169.254')) return 'link-local';
    if (inRange('224.0.0.0', '239.255.255.255')) return 'multicast';
    if (inRange('240.0.0.0', '255.255.255.255')) return 'reserved';
    return 'public';
  }
  if (net.isIP(address) === 6) {
    if (address === '::' || address.startsWith('::ffff:0:')) return 'unspecified';
    if (address === '::1') return 'loopback';
    if (/^(fc|fd)[0-9a-f]{2}:/.test(address)) return 'private';
    if (address.startsWith('fe8') || address.startsWith('fe9') || address.startsWith('fea') || address.startsWith('feb')) return 'link-local';
    if (address.startsWith('ff')) return 'multicast';
    return 'public';
  }
  return 'unknown';
}

function dangerousAddress(kind) {
  return ['unspecified', 'link-local', 'multicast', 'reserved', 'unknown'].includes(kind);
}

function sameOrigin(left, right) {
  const a = normalizeOrigin(left);
  const b = normalizeOrigin(right);
  return !!a && a === b;
}

module.exports = { normalizeOrigin, classifyAddress, dangerousAddress, sameOrigin };
