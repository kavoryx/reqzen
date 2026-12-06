// Sends one request from the main process. No redirects (3xx is returned as-is), time and size limits.
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const { classifyAddress, dangerousAddress, normalizeOrigin } = require('./networkPolicy');

const TIMEOUT_MS = 20000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DROP_RESPONSE_HEADERS = new Set(['set-cookie', 'authorization', 'proxy-authorization']);

function inferBodyContentType(body) {
  const value = String(body ?? '').trim();
  if (!value) return 'text/plain; charset=utf-8';
  try {
    JSON.parse(value);
    return 'application/json';
  } catch {
    if (value.startsWith('<') && value.endsWith('>')) return 'application/xml';
    if (/(^|&)[^=&\s]+=[^&\s]*/.test(value)) return 'application/x-www-form-urlencoded';
    return 'text/plain; charset=utf-8';
  }
}

function bodyHeaders(headers, body) {
  const output = { ...(headers || {}) };
  if (body !== null && body !== undefined
    && !Object.keys(output).some((name) => name.toLowerCase() === 'content-type')) {
    output['Content-Type'] = inferBodyContentType(body);
  }
  return output;
}

function requestError(error, url) {
  const code = error && typeof error.code === 'string' ? error.code : '';
  const detail = error && typeof error.message === 'string' ? error.message : '';
  if ((code === 'EPROTO' || /WRONG_VERSION_NUMBER/i.test(detail)) && url.protocol === 'https:') {
    return new Error('The HTTPS connection failed because the server did not complete a TLS handshake. If this is a local HTTP server, change the environment address from https:// to http:// and retry.');
  }
  return error instanceof Error ? error : new Error('The request failed.');
}

async function resolveConnection(url, policy) {
  const u = new URL(url);
  if (!policy) return null;
  const expected = normalizeOrigin(policy.origin);
  if (!expected || normalizeOrigin(url) !== expected) throw new Error('The request destination no longer matches the selected environment.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const answers = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true, verbatim: true });
  if (!answers.length) throw new Error('The destination did not resolve to an address.');
  for (const answer of answers) {
    const kind = classifyAddress(answer.address);
    if (dangerousAddress(kind)) throw new Error(`The destination resolves to a blocked ${kind} address.`);
    if (!policy.allowPrivate && ['private', 'loopback'].includes(kind)) {
      throw new Error('The destination resolves to a private address that is not explicitly allowed.');
    }
  }
  return answers[0];
}

async function send({ method, url, headers, body, policy }) {
  const resolved = await resolveConnection(url, policy);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const transport = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
    if (!transport) throw new Error('Only http and https requests can be sent.');
    const sentHeaders = bodyHeaders(headers, body);
    const req = transport.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method,
        headers: body !== null && body !== undefined
          ? { ...sentHeaders, 'Content-Length': Buffer.byteLength(body) }
          : sentHeaders,
        timeout: TIMEOUT_MS,
        ...(resolved ? {
          lookup: (_hostname, options, callback) => {
            const address = { address: resolved.address, family: resolved.family };
            if (typeof options === 'object' && options?.all === true) callback(null, [address]);
            else callback(null, address.address, address.family);
          },
        } : {}),
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error('The response is larger than 2 MB, so it was stopped.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const outHeaders = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (!DROP_RESPONSE_HEADERS.has(k.toLowerCase())) outHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
          }
          resolve({ status: res.statusCode, headers: outHeaders, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', (error) => reject(requestError(error, u)));
      },
    );
    req.on('timeout', () => req.destroy(new Error('The server did not answer in time.')));
    req.on('error', (error) => reject(requestError(error, u)));
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

function requestHeaders(headers, token, noAuth) {
  return noAuth === true ? { ...(headers || {}) } : { ...(headers || {}), Authorization: `Bearer ${token}` };
}

module.exports = { send, requestHeaders, bodyHeaders, inferBodyContentType, TIMEOUT_MS, MAX_RESPONSE_BYTES };
