// Proxy choice: this environment's own proxy, then the system setting, then none. A bypass list (no-proxy) applies to both.
// A proxy never widens what a request may reach: the target origin is still checked first (see lib/httpRun.js).

const PROXY_PROTOCOLS = ['http:', 'https:'];

/** Parses "http://user:pass@host:8080" into { protocol, host, port, auth }; null when it is not usable. */
function parseProxyUrl(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`); } catch { return null; }
  if (!PROXY_PROTOCOLS.includes(url.protocol) || !url.hostname) return null;
  return {
    protocol: url.protocol,
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
    auth: url.username ? { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) } : null,
  };
}

/** True when the host is on the bypass list: names, ".suffix" and "*.suffix" entries, "*" for everything, ports ignored. */
function bypassed(hostname, noProxy) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  const entries = String(Array.isArray(noProxy) ? noProxy.join(',') : noProxy || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  return entries.some((entry) => {
    if (entry === '*') return true;
    const bare = entry.replace(/:\d+$/, '');
    if (bare.startsWith('*.')) return host.endsWith(bare.slice(1));
    if (bare.startsWith('.')) return host.endsWith(bare) || host === bare.slice(1);
    return host === bare;
  });
}

/** Reads a system answer such as "PROXY host:8080; DIRECT" (the format Electron's session.resolveProxy returns). */
function parseSystemProxy(answer) {
  for (const part of String(answer || '').split(';').map((p) => p.trim()).filter(Boolean)) {
    const [kind, target] = part.split(/\s+/);
    if (/^direct$/i.test(kind)) return null;
    if (/^(proxy|https)$/i.test(kind) && target) return parseProxyUrl(`${/^https$/i.test(kind) ? 'https' : 'http'}://${target}`);
  }
  return null;
}

/**
 * @param {{url: string, environmentProxy?: string, noProxy?: string, systemProxy?: string}} options
 * @returns {{proxy: object|null, source: 'environment'|'system'|'none'|'bypass'}}
 */
function chooseProxy({ url, environmentProxy, noProxy, systemProxy }) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return { proxy: null, source: 'none' }; }
  if (bypassed(host, noProxy)) return { proxy: null, source: 'bypass' };
  const own = parseProxyUrl(environmentProxy);
  if (own) return { proxy: own, source: 'environment' };
  const system = parseSystemProxy(systemProxy);
  if (system) return { proxy: system, source: 'system' };
  return { proxy: null, source: 'none' };
}

const proxyAuthHeader = (proxy) => (proxy && proxy.auth ? { 'Proxy-Authorization': `Basic ${Buffer.from(`${proxy.auth.username}:${proxy.auth.password}`).toString('base64')}` } : {});

module.exports = { parseProxyUrl, parseSystemProxy, bypassed, chooseProxy, proxyAuthHeader };
