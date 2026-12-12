const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const authz = require('../fixtures/servers/authz');
const { send } = require('../../lib/httpRun');
const oauth = require('../../lib/auth/oauth');

const realSend = (req) => send({ ...req, policy: req.policy || { origin: new URL(req.url).origin, allowPrivate: true } });

async function boot(t, options) {
  const server = await authz.start(options);
  t.after(() => server.close());
  const config = {
    authorizeUrl: `${server.url}/authorize`, tokenUrl: `${server.url}/token`, deviceUrl: `${server.url}/device`,
    clientId: server.CLIENT.id, clientSecret: server.CLIENT.secret, scopes: ['read'],
  };
  return { server, config };
}

// A stand-in for the user's browser: follows the authorise redirect to the app's loopback address.
const browser = (mutate) => async (authorizeUrl) => {
  const first = await fetch(authorizeUrl, { redirect: 'manual' });
  const location = first.headers.get('location');
  const target = mutate ? mutate(location) : location;
  if (target) await fetch(target).catch(() => undefined);
};
const portOpen = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });

test('PKCE matches the RFC 7636 example, and verifiers and states are random and long enough', () => {
  assert.equal(oauth.challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const a = oauth.generateVerifier(); const b = oauth.generateVerifier();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43,128}$/);
  assert.match(oauth.generateState(), /^[A-Za-z0-9_-]{22,}$/);
  assert.equal(oauth.sameSecret('abc', 'abc'), true);
  assert.equal(oauth.sameSecret('abc', 'abd'), false);
  assert.equal(oauth.sameSecret('abc', 'abcd'), false);
});

test('code + PKCE: shows the redirect address, gets a token, and the listener is gone afterwards', async (t) => {
  const { server, config } = await boot(t);
  let ready;
  const token = await oauth.runCodeFlow(config, { send: realSend, openExternal: browser(), onReady: (info) => { ready = info; } });
  assert.match(token.accessToken, /^AT-/);
  assert.match(token.refreshToken, /^RT-/);
  assert.ok(token.expiresAt > Date.now());
  assert.match(ready.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  const exchange = server.requests.find((r) => r.path === '/token');
  assert.equal(exchange.form.redirect_uri, ready.redirectUri);
  assert.ok(exchange.form.code_verifier.length >= 43);
  assert.equal(server.requests.find((r) => r.path === '/authorize').query.code_challenge_method, 'S256');
  assert.equal(await portOpen(Number(new URL(ready.redirectUri).port)), false);
});

test('a callback with the wrong state is refused, ends the sign-in and nothing is exchanged', async (t) => {
  const { server, config } = await boot(t);
  await assert.rejects(
    oauth.runCodeFlow(config, { send: realSend, openExternal: browser((loc) => loc.replace(/state=[^&]+/, 'state=forged')) }),
    (error) => error.code === 'state_mismatch' && !/forged|CODE-/.test(error.message),
  );
  assert.equal(server.requests.filter((r) => r.path === '/token').length, 0);
});

test('a callback with no state is refused too', async (t) => {
  const { config } = await boot(t);
  await assert.rejects(oauth.runCodeFlow(config, { send: realSend, openExternal: browser((loc) => loc.replace(/&?state=[^&]+/, '')) }), (error) => error.code === 'state_mismatch');
});

test('the listener accepts one callback only: a second request to it cannot be answered', async (t) => {
  const { config } = await boot(t);
  let callback = '';
  await oauth.runCodeFlow(config, { send: realSend, openExternal: async (url) => { const r = await fetch(url, { redirect: 'manual' }); callback = r.headers.get('location'); await fetch(callback); } });
  await assert.rejects(fetch(callback), /fetch failed/);
});

test('a code that was already used is refused by the server, and the token it gave is revoked', async (t) => {
  const { server, config } = await boot(t);
  let code = '';
  const token = await oauth.runCodeFlow(config, { send: realSend, openExternal: async (url) => { const r = await fetch(url, { redirect: 'manual' }); const loc = r.headers.get('location'); code = new URL(loc).searchParams.get('code'); await fetch(loc); } });
  assert.equal((await fetch(`${server.url}/resource`, { headers: { authorization: `Bearer ${token.accessToken}` } })).status, 200);
  const replay = await fetch(`${server.url}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: server.CLIENT.id, client_secret: server.CLIENT.secret, redirect_uri: 'x', code_verifier: 'y' }) });
  assert.equal(replay.status, 400);
  assert.equal((await fetch(`${server.url}/resource`, { headers: { authorization: `Bearer ${token.accessToken}` } })).status, 401);
});

test('the listener closes when nobody comes back in time', async () => {
  const listener = oauth.startLoopback({ state: 's', timeoutMs: 60 });
  await listener.ready;
  const port = listener.port;
  await assert.rejects(listener.result, (error) => error.code === 'timeout');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await portOpen(port), false);
});

test('the listener binds to 127.0.0.1 and ignores requests for other hosts, paths and methods', async () => {
  const listener = oauth.startLoopback({ state: 'abc', timeoutMs: 2000 });
  await listener.ready;
  const port = listener.port;
  const call = (options) => new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port, ...options }, (res) => { res.resume(); resolve(res.statusCode); }); req.on('error', reject); req.end(); });
  assert.equal(await call({ path: '/callback?code=x&state=abc', headers: { host: `evil.example:${port}` } }), 404);
  assert.equal(await call({ path: '/other?code=x&state=abc' }), 404);
  assert.equal(await call({ path: '/callback?code=x&state=abc', method: 'POST' }), 404);
  listener.cancel();
  await assert.rejects(listener.result, (error) => error.code === 'cancelled');
});

test('a provider refusal ends the sign-in with a plain message', async (t) => {
  const { server, config } = await boot(t);
  server.control.denyNextAuthorize();
  await assert.rejects(oauth.runCodeFlow(config, { send: realSend, openExternal: browser() }), (error) => error.code === 'access_denied' && /did not allow/.test(error.message));
});

test('cancelling stops the wait and closes the listener', async (t) => {
  const { config } = await boot(t);
  const controller = new AbortController();
  let port = 0;
  const run = oauth.runCodeFlow(config, { send: realSend, signal: controller.signal, onReady: (info) => { port = Number(new URL(info.redirectUri).port); }, openExternal: async () => { controller.abort(); } });
  await assert.rejects(run, (error) => error.code === 'cancelled');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await portOpen(port), false);
});

test('device code: shows the code, waits, and gets a token once approved', async (t) => {
  const { server, config } = await boot(t);
  let shown; let polls = 0; const waits = [];
  const sleep = async (ms) => { waits.push(ms); polls += 1; if (polls === 3) server.control.approveDevice(); };
  const token = await oauth.runDeviceFlow(config, { send: realSend, sleep, onCode: (info) => { shown = info; } });
  assert.equal(shown.userCode, 'ABCD-1234');
  assert.match(shown.verificationUri, /\/device\/verify$/);
  assert.match(token.accessToken, /^AT-/);
  assert.equal(polls, 3);
  assert.deepEqual(waits, [1000, 1000, 1000]);
});

test('device code: slow_down makes the wait longer, a refusal and an expiry are explained', async (t) => {
  const first = await boot(t);
  first.server.control.slowDownOnce();
  const waits = []; let n = 0;
  await oauth.runDeviceFlow(first.config, { send: realSend, sleep: async (ms) => { waits.push(ms); n += 1; if (n === 2) first.server.control.approveDevice(); } });
  assert.deepEqual(waits, [1000, 6000]);
  const second = await boot(t);
  second.server.control.denyDevice();
  await assert.rejects(oauth.runDeviceFlow(second.config, { send: realSend, sleep: async () => { second.server.control.denyDevice(); } }), (error) => error.code === 'access_denied');
  const third = await boot(t);
  let clock = 0;
  await assert.rejects(oauth.runDeviceFlow(third.config, { send: realSend, now: () => clock, sleep: async () => { clock += 700 * 1000; } }), (error) => error.code === 'expired_token');
});

test('client credentials: body and Basic client authentication both work, no refresh token is issued', async (t) => {
  const { server, config } = await boot(t);
  const body = await oauth.runClientCredentials(config, { send: realSend });
  assert.match(body.accessToken, /^AT-/);
  assert.equal(body.refreshToken, '');
  const basic = await oauth.runClientCredentials({ ...config, clientAuth: 'basic' }, { send: realSend });
  assert.match(basic.accessToken, /^AT-/);
  assert.match(server.requests.filter((r) => r.path === '/token').pop().headers.authorization, /^Basic /);
  await assert.rejects(oauth.runClientCredentials({ ...config, clientSecret: '' }, { send: realSend }), (error) => error.code === 'bad_config');
});

test('errors never contain the client secret, the code or the tokens', async (t) => {
  const { config } = await boot(t);
  const error = await oauth.runClientCredentials({ ...config, clientSecret: 'WRONG-SECRET-VALUE' }, { send: realSend }).catch((e) => e);
  assert.equal(error.code, 'invalid_client');
  assert.ok(!error.message.includes('WRONG-SECRET-VALUE'));
  assert.ok(!error.message.includes('FAKE-CLIENT-SECRET'));
});

test('refresh: rotates the refresh token, an old one stops working, and the one-minute rule', async (t) => {
  const { config } = await boot(t);
  const first = await oauth.runCodeFlow(config, { send: realSend, openExternal: browser() });
  const second = await oauth.refreshAccessToken(config, first.refreshToken, { send: realSend });
  assert.notEqual(second.accessToken, first.accessToken);
  assert.notEqual(second.refreshToken, first.refreshToken);
  await assert.rejects(oauth.refreshAccessToken(config, first.refreshToken, { send: realSend }), (error) => error.code === 'invalid_grant');
  await assert.rejects(oauth.refreshAccessToken(config, '', { send: realSend }), (error) => error.code === 'no_refresh_token');
  const now = 1_000_000;
  assert.equal(oauth.needsRefresh(now + 61_000, now), false);
  assert.equal(oauth.needsRefresh(now + 60_000, now), true);
  assert.equal(oauth.needsRefresh(now - 5, now), true);
  assert.equal(oauth.needsRefresh(0, now), false);
});

test('token responses are read strictly', () => {
  assert.throws(() => oauth.readTokenResponse({ token_type: 'Bearer' }), /did not return an access token/);
  assert.throws(() => oauth.readTokenResponse({ access_token: 'x', token_type: 'mac' }), (e) => e.code === 'unsupported_token_type');
  assert.throws(() => oauth.readTokenResponse({ access_token: 'x'.repeat(8001) }), /longer than 8,000/);
  const ok = oauth.readTokenResponse({ access_token: 'abc', expires_in: 120, refresh_token: 'r', scope: 'a b' }, 1000);
  assert.deepEqual(ok, { accessToken: 'abc', refreshToken: 'r', expiresAt: 121000, scope: 'a b', tokenType: 'Bearer' });
  assert.equal(oauth.readTokenResponse({ access_token: 'abc' }).expiresAt, 0);
});

test('bad endpoint addresses are explained before anything is sent', async () => {
  await assert.rejects(oauth.runCodeFlow({ authorizeUrl: 'nope', tokenUrl: 'http://127.0.0.1:1/t', clientId: 'c' }, { send: realSend, openExternal: async () => {} }), /authorise address is not valid/);
  await assert.rejects(oauth.runCodeFlow({ authorizeUrl: 'ftp://x/a', tokenUrl: 'http://127.0.0.1:1/t', clientId: 'c' }, { send: realSend, openExternal: async () => {} }), /must start with http or https/);
  await assert.rejects(oauth.runDeviceFlow({ deviceUrl: 'http://127.0.0.1:1/d', tokenUrl: 'http://127.0.0.1:1/t', clientId: '' }, { send: realSend }), /client ID is required/);
});
