'use strict';

// HTTP Digest (RFC 7616, RFC 2617): read the server's challenge, answer it once. MD5 and SHA-256, qop "auth" or none.

const crypto = require('node:crypto');

const hash = (algorithm, text) => crypto.createHash(algorithm === 'SHA-256' ? 'sha256' : 'md5').update(text, 'utf8').digest('hex');

/** Splits `key=value, key="quoted, value"` pairs. Quoted strings may contain commas and escaped quotes. */
function parseParams(text) {
  const out = {};
  const pattern = /([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]*))/g;
  let match;
  while ((match = pattern.exec(text))) out[match[1].toLowerCase()] = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
  return out;
}

/** Finds the Digest challenge in a WWW-Authenticate header value (it may hold several challenges). Null when there is none. */
function parseChallenge(headerValue) {
  const value = Array.isArray(headerValue) ? headerValue.join(', ') : String(headerValue || '');
  const at = value.search(/(^|[\s,])Digest\s/i);
  if (at < 0) return null;
  const params = parseParams(value.slice(at).replace(/^[\s,]*Digest\s+/i, ''));
  if (!params.realm && params.realm !== '') return null;
  if (!params.nonce) return null;
  const algorithm = (params.algorithm || 'MD5').toUpperCase();
  const qops = String(params.qop || '').split(',').map((q) => q.trim().toLowerCase()).filter(Boolean);
  return { realm: params.realm, nonce: params.nonce, opaque: params.opaque, algorithm, qop: qops.includes('auth') ? 'auth' : '', qopOffered: qops };
}

const quote = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The Authorization header answering `challenge`. `request` is { method, url }.
 * `cnonce` and `nc` are given by tests; the app uses fresh random ones.
 */
function digestHeader({ challenge, username, password, method, url, cnonce = crypto.randomBytes(8).toString('hex'), nc = '00000001' }) {
  if (!['MD5', 'SHA-256'].includes(challenge.algorithm)) throw new Error(`The server asked for the Digest algorithm ${challenge.algorithm.slice(0, 20)}, which is not supported.`);
  if (challenge.qopOffered.length && !challenge.qop) throw new Error('The server only offers a Digest quality of protection that is not supported (only "auth" is).');
  if (/[\r\n]/.test(`${username}${password}`)) throw new Error('The credentials must not contain a line break.');
  const target = new URL(url);
  const uri = `${target.pathname}${target.search}`;
  const ha1 = hash(challenge.algorithm, `${username}:${challenge.realm}:${password}`);
  const ha2 = hash(challenge.algorithm, `${String(method).toUpperCase()}:${uri}`);
  const response = challenge.qop === 'auth'
    ? hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${nc}:${cnonce}:auth:${ha2}`)
    : hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${ha2}`);
  const parts = [`username=${quote(username)}`, `realm=${quote(challenge.realm)}`, `nonce=${quote(challenge.nonce)}`, `uri=${quote(uri)}`];
  if (challenge.algorithm !== 'MD5' || false) parts.push(`algorithm=${challenge.algorithm}`);
  if (challenge.qop === 'auth') parts.push('qop=auth', `nc=${nc}`, `cnonce=${quote(cnonce)}`);
  parts.push(`response=${quote(response)}`);
  if (challenge.opaque !== undefined) parts.push(`opaque=${quote(challenge.opaque)}`);
  return `Digest ${parts.join(', ')}`;
}

module.exports = { parseChallenge, digestHeader, parseParams };
