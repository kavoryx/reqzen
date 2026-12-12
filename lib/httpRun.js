// Sends one request from the main process. No redirects (3xx is returned as-is), time and size limits.
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');
const { proxyAuthHeader } = require('./network/proxy');
const tlsErrors = require('./network/tlsErrors');
const { createCapture } = require('./largeResponse');
const { classifyAddress, dangerousAddress, normalizeOrigin } = require('./networkPolicy');

const TIMEOUT_MS = 30000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 120000;

function clampTimeout(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n))) : TIMEOUT_MS;
}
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
  const explained = tlsErrors.explain(error);
  if (explained && error instanceof Error) {
    error.appCode = explained.code;
    error.nextStep = explained.nextStep;
    if (!error.message.includes(explained.nextStep)) error.message = `${error.message} ${explained.nextStep}`;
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

/** Opens a CONNECT tunnel through an HTTP proxy to host:port. Failures carry `proxy: true`. */
function openTunnel(proxy, target, timeout = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const transport = proxy.protocol === 'https:' ? https : http;
    const fail = (message, cause) => reject(Object.assign(new Error(message), { proxy: true, code: cause && cause.code }));
    const req = transport.request({
      host: proxy.host, port: proxy.port, method: 'CONNECT', path: `${target.hostname}:${target.port}`, timeout,
      headers: { Host: `${target.hostname}:${target.port}`, ...proxyAuthHeader(proxy) },
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode === 200) { resolve(socket); return; }
      socket.destroy();
      fail(res.statusCode === 407 ? 'The proxy asked for credentials that were missing or wrong.' : `The proxy refused the connection (HTTP ${res.statusCode}).`);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('The proxy did not answer in time.'), { code: 'ETIMEDOUT' })));
    req.on('error', (error) => fail(`The proxy could not be reached. ${error && error.message ? error.message : ''}`.trim(), error));
    req.end();
  });
}

async function send({ method, url, headers, body, policy, signal, timeoutMs }) {
  const timeout = timeoutMs === undefined ? TIMEOUT_MS : clampTimeout(timeoutMs);
  const cancelled = () => Object.assign(new Error('The request was cancelled.'), { cancelled: true });
  if (signal && signal.aborted) throw cancelled();
  const proxy = policy && policy.proxy ? policy.proxy : null;
  let resolved = null;
  try {
    resolved = await resolveConnection(url, policy);
  } catch (error) {
    // Behind a proxy the proxy may be the only resolver that knows the name. Blocked addresses still stop the request.
    if (!(proxy && error && ['ENOTFOUND', 'EAI_AGAIN'].includes(error.code))) throw error;
  }
  const u = new URL(url);
  const isHttps = u.protocol === 'https:';
  const transport = isHttps ? https : u.protocol === 'http:' ? http : null;
  if (!transport) throw new Error('Only http and https requests can be sent.');
  const acceptInvalid = isHttps && !!policy && policy.allowInvalidCertificate === true;
  const tlsOptions = isHttps && policy && policy.tls ? policy.tls : {};
  const target = { hostname: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (isHttps ? 443 : 80) };
  const tunnel = proxy && isHttps ? await openTunnel(proxy, target, timeout) : null;
  return new Promise((resolve, reject) => {
    const sentHeaders = bodyHeaders(headers, body);
    const withLength = body !== null && body !== undefined ? { ...sentHeaders, 'Content-Length': Buffer.byteLength(body) } : sentHeaders;
    const common = { method, timeout };
    let options;
    let requestTransport = transport;
    if (proxy && !isHttps) {
      requestTransport = proxy.protocol === 'https:' ? https : http;
      options = { ...common, hostname: proxy.host, port: proxy.port, path: url, headers: { ...withLength, Host: u.host, ...proxyAuthHeader(proxy) } };
    } else if (tunnel) {
      options = {
        ...common, hostname: u.hostname, port: target.port, path: `${u.pathname}${u.search}`, headers: withLength,
        // The agent hands out the already-open tunnel, so the request cannot bypass the proxy and the TLS options apply to it.
        agent: Object.assign(new https.Agent({ keepAlive: false }), {
          createConnection: () => tls.connect({ socket: tunnel, host: target.hostname, servername: net.isIP(target.hostname) ? undefined : target.hostname, ...tlsOptions, rejectUnauthorized: !acceptInvalid }),
        }),
      };
    } else {
      options = {
        ...common, protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80), path: `${u.pathname}${u.search}`, headers: withLength,
        // Per-environment option for local or test servers with a self-signed or expired certificate.
        ...(acceptInvalid ? { rejectUnauthorized: false } : {}),
        ...tlsOptions,
        ...(resolved ? {
          lookup: (_hostname, opts, callback) => {
            const address = { address: resolved.address, family: resolved.family };
            if (typeof opts === 'object' && opts?.all === true) callback(null, [address]);
            else callback(null, address.address, address.family);
          },
        } : {}),
      };
    }
    const req = requestTransport.request(options, (res) => {
      const capture = createCapture({ inlineLimit: MAX_RESPONSE_BYTES });
      res.on('data', (c) => {
        let kept;
        try { kept = capture.add(c); } catch (error) { capture.discard(); req.destroy(error); return; }
        if (!kept) {
          capture.discard();
          req.destroy(new Error('The response is larger than 256 MB, so it was stopped.'));
        }
      });
      res.on('end', () => {
        const outHeaders = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (!DROP_RESPONSE_HEADERS.has(k.toLowerCase())) outHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
        }
        resolve({
          status: res.statusCode, headers: outHeaders, setCookies: [].concat(res.headers['set-cookie'] || []).map(String).slice(0, 50), ...capture.finish(/json/i.test(String(res.headers['content-type'] || '')) ? 'json' : 'txt'),
          ...(acceptInvalid ? { warnings: ['invalid-certificate-accepted'] } : {}),
          ...(proxy ? { via: { proxy: `${proxy.host}:${proxy.port}`, source: policy.proxySource || 'environment' } } : {}),
        });
      });
      res.on('close', () => { if (!res.complete) capture.discard(); });
      res.on('error', (error) => { capture.discard(); reject(requestError(error, u)); });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' })));
    req.on('error', (error) => reject(signal && signal.aborted ? cancelled() : requestError(error, u)));
    if (signal) {
      const onAbort = () => req.destroy(cancelled());
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', onAbort));
    }
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

function requestHeaders(headers, token, noAuth) {
  return noAuth === true ? { ...(headers || {}) } : { ...(headers || {}), Authorization: `Bearer ${token}` };
}

module.exports = { send, resolveConnection, openTunnel, requestError, requestHeaders, bodyHeaders, inferBodyContentType, clampTimeout, TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, MAX_RESPONSE_BYTES };
