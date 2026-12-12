'use strict';

// Per-environment cookie jar (S60). Cookies are credentials, so:
//  - they live in memory only and are gone when the app closes;
//  - each environment has its own jar, nothing is shared between environments;
//  - a cookie is sent back only to the exact origin (scheme, host, port) that set it;
//  - Secure cookies are never sent over plain http except to loopback;
//  - the list shown to the user never contains values.

const MAX_PER_ENVIRONMENT = 50;
const MAX_PER_ORIGIN = 20;
const MAX_PAIR_BYTES = 4096;
const NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function originOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { origin: parsed.origin, secure: parsed.protocol === 'https:', loopback: /^(localhost|127\.|\[::1\]$)/.test(parsed.hostname), path: parsed.pathname || '/' };
  } catch { return null; }
}

function defaultPath(path) {
  if (!path || path[0] !== '/') return '/';
  const last = path.lastIndexOf('/');
  return last <= 0 ? '/' : path.slice(0, last);
}

function parseSetCookie(line, now, from) {
  const parts = String(line).split(';');
  const pair = parts.shift();
  const eq = pair.indexOf('=');
  if (eq < 1) return null;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!NAME_PATTERN.test(name) || Buffer.byteLength(name) + Buffer.byteLength(value) > MAX_PAIR_BYTES) return null;
  const cookie = { name, value, path: defaultPath(from.path), secure: false, httpOnly: false, sameSite: '', expiresAt: 0 };
  let maxAge = null;
  let expires = null;
  for (const raw of parts) {
    const at = raw.indexOf('=');
    const key = (at < 0 ? raw : raw.slice(0, at)).trim().toLowerCase();
    const val = at < 0 ? '' : raw.slice(at + 1).trim();
    if (key === 'path' && val.startsWith('/')) cookie.path = val;
    else if (key === 'secure') cookie.secure = true;
    else if (key === 'httponly') cookie.httpOnly = true;
    else if (key === 'samesite') cookie.sameSite = val.toLowerCase();
    else if (key === 'max-age' && /^-?\d+$/.test(val)) maxAge = Number(val);
    else if (key === 'expires') { const t = Date.parse(val); if (Number.isFinite(t)) expires = t; }
    // Domain is deliberately ignored: a cookie is never widened beyond the exact origin that set it.
  }
  if (maxAge !== null) cookie.expiresAt = maxAge <= 0 ? -1 : now + maxAge * 1000;
  else if (expires !== null) cookie.expiresAt = expires <= now ? -1 : expires;
  // A Secure cookie from a plain-http origin (other than loopback) is refused.
  if (cookie.secure && !from.secure && !from.loopback) return null;
  return cookie;
}

function pathMatches(cookiePath, requestPath) {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

function createCookieJar({ now = () => Date.now() } = {}) {
  const jars = new Map(); // environmentId -> Map(origin|path|name -> cookie)

  const jarFor = (environmentId) => {
    if (!jars.has(environmentId)) jars.set(environmentId, new Map());
    return jars.get(environmentId);
  };
  const live = (cookie) => cookie.expiresAt === 0 || cookie.expiresAt > now();

  return {
    // Remember cookies from a response. Returns the values stored so the caller can mask them.
    store(environmentId, url, setCookieLines) {
      const from = originOf(url);
      if (!environmentId || !from || !Array.isArray(setCookieLines)) return [];
      const jar = jarFor(environmentId);
      const stored = [];
      for (const line of setCookieLines.slice(0, 50)) {
        const cookie = parseSetCookie(line, now(), from);
        if (!cookie) continue;
        const key = `${from.origin}|${cookie.path}|${cookie.name}`;
        if (cookie.expiresAt === -1) { jar.delete(key); continue; }
        if (!jar.has(key)) {
          const forOrigin = [...jar.values()].filter((c) => c.origin === from.origin).length;
          if (forOrigin >= MAX_PER_ORIGIN || jar.size >= MAX_PER_ENVIRONMENT) continue;
        }
        jar.set(key, { ...cookie, origin: from.origin });
        stored.push(cookie.value);
      }
      return stored;
    },
    // The Cookie header for a request, or '' when nothing applies.
    header(environmentId, url) {
      const to = originOf(url);
      const jar = jars.get(environmentId);
      if (!to || !jar) return '';
      const pairs = [];
      for (const [key, cookie] of jar) {
        if (!live(cookie)) { jar.delete(key); continue; }
        if (cookie.origin !== to.origin) continue;
        if (cookie.secure && !to.secure && !to.loopback) continue;
        if (!pathMatches(cookie.path, to.path)) continue;
        pairs.push(cookie);
      }
      pairs.sort((a, b) => b.path.length - a.path.length);
      return pairs.map((c) => `${c.name}=${c.value}`).join('; ');
    },
    // What the user may see: no values.
    list(environmentId) {
      const jar = jars.get(environmentId);
      if (!jar) return [];
      const rows = [];
      for (const [key, cookie] of jar) {
        if (!live(cookie)) { jar.delete(key); continue; }
        rows.push({ name: cookie.name, origin: cookie.origin, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, expiresAt: cookie.expiresAt || null });
      }
      return rows.sort((a, b) => a.origin.localeCompare(b.origin) || a.name.localeCompare(b.name));
    },
    clear(environmentId) {
      const jar = jars.get(environmentId);
      const count = jar ? jar.size : 0;
      jars.delete(environmentId);
      return count;
    },
    clearAll() { jars.clear(); },
  };
}

module.exports = { createCookieJar, parseSetCookie, originOf, MAX_PER_ENVIRONMENT, MAX_PER_ORIGIN };
