// A small OAuth 2 authorisation server on loopback for tests. Fake clients, fake tokens, no real secrets.
// Supports: authorization code + PKCE (S256, single-use codes, replay revokes), refresh with rotation,
// client credentials, and the device authorization grant.
const http = require('http');
const crypto = require('crypto');
const { listen, runStandalone } = require('./_start');

const CLIENT = { id: 'fixture-client', secret: 'FAKE-CLIENT-SECRET' };
const b64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function start({ tokenTtlSeconds = 3600 } = {}) {
  const requests = [];
  const codes = new Map();    // code -> { redirectUri, challenge, used, tokens: [] }
  const refreshTokens = new Map(); // refresh token -> { valid }
  const accessTokens = new Set();
  const devices = new Map();  // device_code -> { userCode, approved, denied, lastPoll, interval }
  let counter = 0;
  const state = { ttl: tokenTtlSeconds, denyNext: false, interval: 1, slowDownOnce: false };
  const next = (prefix) => `${prefix}-${(counter += 1)}-${crypto.randomBytes(6).toString('hex')}-FAKE`;

  const issue = (extra = {}, { withRefresh = true } = {}) => {
    const access = next('AT');
    accessTokens.add(access);
    const body = { access_token: access, token_type: 'Bearer', expires_in: state.ttl, scope: extra.scope || 'read', ...extra.body };
    if (withRefresh) { const refresh = next('RT'); refreshTokens.set(refresh, { valid: true }); body.refresh_token = refresh; }
    return { access, body };
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(raw));
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), form, headers: req.headers });
      const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };
      const oauthError = (status, error, error_description) => json(status, { error, ...(error_description ? { error_description } : {}) });
      const clientOk = () => {
        const auth = /^Basic (.+)$/.exec(req.headers.authorization || '');
        if (auth) { const [id, secret] = Buffer.from(auth[1], 'base64').toString().split(':').map(decodeURIComponent); return id === CLIENT.id && secret === CLIENT.secret; }
        return form.client_id === CLIENT.id && (form.client_secret === undefined || form.client_secret === CLIENT.secret);
      };

      if (url.pathname === '/authorize' && req.method === 'GET') {
        const q = url.searchParams;
        let redirect;
        try { redirect = new URL(q.get('redirect_uri')); } catch { return json(400, { error: 'invalid_request' }); }
        if (q.get('client_id') !== CLIENT.id || redirect.hostname !== '127.0.0.1' || q.get('response_type') !== 'code') return json(400, { error: 'invalid_request' });
        if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return json(400, { error: 'invalid_request', error_description: 'PKCE is required' });
        if (state.denyNext) { state.denyNext = false; redirect.searchParams.set('error', 'access_denied'); redirect.searchParams.set('state', q.get('state') || ''); res.writeHead(302, { location: redirect.toString() }); return res.end(); }
        const code = next('CODE');
        codes.set(code, { redirectUri: q.get('redirect_uri'), challenge: q.get('code_challenge'), used: false, access: null });
        redirect.searchParams.set('code', code);
        redirect.searchParams.set('state', q.get('state') || '');
        res.writeHead(302, { location: redirect.toString() });
        return res.end();
      }

      if (url.pathname === '/device' && req.method === 'POST') {
        if (form.client_id !== CLIENT.id && !clientOk()) return oauthError(401, 'invalid_client');
        const deviceCode = next('DC');
        const userCode = 'ABCD-1234';
        devices.set(deviceCode, { userCode, approved: false, denied: false, lastPoll: 0, slowed: false });
        return json(200, { device_code: deviceCode, user_code: userCode, verification_uri: `http://127.0.0.1:${server.address().port}/device/verify`, expires_in: 600, interval: state.interval });
      }

      if (url.pathname === '/token' && req.method === 'POST') {
        if (!clientOk()) return oauthError(401, 'invalid_client');
        const grant = form.grant_type;
        if (grant === 'authorization_code') {
          const entry = codes.get(form.code);
          if (!entry) return oauthError(400, 'invalid_grant');
          if (entry.used) { if (entry.access) accessTokens.delete(entry.access); return oauthError(400, 'invalid_grant', 'code already used'); }
          entry.used = true;
          if (form.redirect_uri !== entry.redirectUri) return oauthError(400, 'invalid_grant', 'redirect_uri mismatch');
          const challenge = b64url(crypto.createHash('sha256').update(String(form.code_verifier || ''), 'ascii').digest());
          if (!form.code_verifier || challenge !== entry.challenge) return oauthError(400, 'invalid_grant', 'PKCE verification failed');
          const issued = issue();
          entry.access = issued.access;
          return json(200, issued.body);
        }
        if (grant === 'refresh_token') {
          const old = refreshTokens.get(form.refresh_token);
          if (!old || !old.valid) return oauthError(400, 'invalid_grant');
          old.valid = false; // rotation: each refresh token works once
          return json(200, issue().body);
        }
        if (grant === 'client_credentials') {
          if (!form.client_secret && !/^Basic /.test(req.headers.authorization || '')) return oauthError(401, 'invalid_client');
          return json(200, issue({ scope: form.scope || 'read' }, { withRefresh: false }).body);
        }
        if (grant === 'urn:ietf:params:oauth:grant-type:device_code') {
          const device = devices.get(form.device_code);
          if (!device) return oauthError(400, 'invalid_grant');
          if (state.slowDownOnce && !device.slowed) { device.slowed = true; return oauthError(400, 'slow_down'); }
          if (device.denied) return oauthError(400, 'access_denied');
          if (!device.approved) return oauthError(400, 'authorization_pending');
          return json(200, issue().body);
        }
        return oauthError(400, 'unsupported_grant_type');
      }

      if (url.pathname === '/resource' && req.method === 'GET') {
        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '');
        return bearer && accessTokens.has(bearer[1]) ? json(200, { ok: true }) : json(401, { error: 'invalid_token' });
      }
      return json(404, { error: 'unknown route' });
    });
  });

  return listen(server).then((r) => ({
    ...r, requests, CLIENT,
    control: {
      approveDevice() { for (const d of devices.values()) d.approved = true; },
      denyDevice() { for (const d of devices.values()) d.denied = true; },
      denyNextAuthorize() { state.denyNext = true; },
      slowDownOnce() { state.slowDownOnce = true; },
      setTtl(seconds) { state.ttl = seconds; },
      revokeAccess(token) { accessTokens.delete(token); },
      revokeAllRefresh() { for (const r of refreshTokens.values()) r.valid = false; },
      get tokenCount() { return counter; },
    },
  }));
}

module.exports = { start, CLIENT };
if (require.main === module) runStandalone(start);
