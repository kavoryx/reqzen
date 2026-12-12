// Opens the socket a stream runs on. It applies the same rules as an ordinary request: the destination must match the environment,
// the address is resolved once and pinned, blocked addresses are refused, and the proxy and TLS options of the environment are used.
const net = require('net');
const tls = require('tls');
const { resolveConnection, openTunnel, requestError } = require('../httpRun');

const CONNECT_TIMEOUT_MS = 15000;

/** ws -> http and wss -> https, so one origin rule covers every protocol. */
function httpEquivalent(url) {
  const u = new URL(url);
  if (u.protocol === 'ws:') u.protocol = 'http:';
  else if (u.protocol === 'wss:') u.protocol = 'https:';
  return u;
}

/**
 * @returns {Promise<{ socket: import('net').Socket, secure: boolean, url: URL, via?: object, warnings?: string[] }>}
 */
async function connectSocket(url, policy, { signal, timeoutMs = CONNECT_TIMEOUT_MS, alpn } = {}) {
  const cancelled = () => Object.assign(new Error('The connection was cancelled.'), { cancelled: true });
  if (signal && signal.aborted) throw cancelled();
  const web = httpEquivalent(url);
  if (!['http:', 'https:'].includes(web.protocol)) throw new Error('Only ws, wss, http and https addresses can be used.');
  const secure = web.protocol === 'https:';
  const proxy = policy && policy.proxy ? policy.proxy : null;
  let resolved = null;
  try {
    resolved = await resolveConnection(web.href, policy);
  } catch (error) {
    if (!(proxy && error && ['ENOTFOUND', 'EAI_AGAIN'].includes(error.code))) throw error;
  }
  const host = web.hostname.replace(/^\[|\]$/g, '');
  const port = Number(web.port) || (secure ? 443 : 80);
  const acceptInvalid = secure && !!policy && policy.allowInvalidCertificate === true;
  const tlsOptions = secure && policy && policy.tls ? policy.tls : {};

  let raw;
  if (proxy) raw = await openTunnel(proxy, { hostname: host, port }, timeoutMs);
  else raw = await new Promise((resolve, reject) => {
    const socket = net.connect({ host: resolved ? resolved.address : host, port, family: resolved ? resolved.family : undefined });
    const timer = setTimeout(() => socket.destroy(Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' })), timeoutMs);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('error', (error) => { clearTimeout(timer); reject(requestError(error, web)); });
  });

  let socket = raw;
  if (secure) {
    socket = await new Promise((resolve, reject) => {
      const secureSocket = tls.connect({ socket: raw, servername: net.isIP(host) ? undefined : host, ...(alpn ? { ALPNProtocols: alpn } : {}), ...tlsOptions, rejectUnauthorized: !acceptInvalid });
      secureSocket.once('secureConnect', () => resolve(secureSocket));
      secureSocket.once('error', (error) => { raw.destroy(); reject(requestError(error, web)); });
    });
  }
  if (signal) {
    const onAbort = () => socket.destroy(cancelled());
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    socket.once('close', () => signal.removeEventListener('abort', onAbort));
  }
  return {
    socket, secure, url: web,
    ...(proxy ? { via: { proxy: `${proxy.host}:${proxy.port}`, source: policy.proxySource || 'environment' } } : {}),
    ...(acceptInvalid ? { warnings: ['invalid-certificate-accepted'] } : {}),
  };
}

module.exports = { connectSocket, httpEquivalent, CONNECT_TIMEOUT_MS };
