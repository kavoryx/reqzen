// OAuth token types through the real IPC handlers, against the local test authorisation server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const authz = require('../fixtures/servers/authz');
const tokenTypes = require('../../lib/tokenTypes');

async function boot(t) {
  const server = await authz.start();
  t.after(() => server.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-oauth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, JSON.stringify({
    format: 'api-explorer-snapshot', formatVersion: 1, services: [{ serviceId: 's1', name: 'Shop' }],
    environments: [
      { environmentId: 'stg', name: 'Staging', baseUrl: server.url, enabled: true, production: false },
      { environmentId: 'prod', name: 'Prod', baseUrl: 'https://prod.example', enabled: true, production: false },
    ],
    operations: [{ operationId: 'shop.get', revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'GET', pathTemplate: '/orders/{id}' }],
  }));
  const handlers = {};
  const app = { getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), on() {} };
  class Window { constructor() { this.webContents = { on() {} }; } loadFile() { return Promise.resolve(); } static fromWebContents() { return null; } static getFocusedWindow() { return null; } }
  const electron = {
    app, BrowserWindow: Window, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }), showMessageBox: async () => ({ response: 0 }) },
    shell: { openExternal: async () => { throw new Error('the real browser must not be opened in tests'); } },
    ipcMain: { handle: (n, h) => { handlers[n] = h; }, on() {} }, Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    nativeTheme: { on() {}, shouldUseDarkColors: false },
    session: { defaultSession: { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const original = Module._load;
  Module._load = function (request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
  process.env.REQZEN_USER_DATA = dir;
  process.env.REQZEN_OAUTH_TEST_BROWSER = '1';
  t.after(() => { delete process.env.REQZEN_OAUTH_TEST_BROWSER; });
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const prompts = [];
  const event = { sender: { send: (_channel, payload) => prompts.push(payload), isDestroyed: () => false } };
  await handlers['snapshot:open'](event);
  const base = { name: 'Provider', mode: 'oauth', environmentIds: [] };
  const oauth = (extra) => ({ flow: 'client_credentials', tokenUrl: `${server.url}/token`, clientId: server.CLIENT.id, clientSecret: server.CLIENT.secret, scopes: 'read', ...extra });
  const save = (config, id) => handlers['tokenTypes:save'](event, { ...(id ? { id } : {}), config });
  const fetchToken = (id, environmentId = 'stg', extra = {}) => handlers['token:fetch'](event, { tokenTypeId: id, environmentId, ...extra });
  return { server, dir, handlers, event, prompts, base, oauth, save, fetchToken };
}

test('a saved OAuth token type never shows its client secret to the window or writes it to the token file', async (t) => {
  const b = await boot(t);
  const saved = await b.save({ ...b.base, oauth: b.oauth() });
  assert.equal(saved.ok, true, JSON.stringify(saved.problems));
  const type = saved.types[0];
  assert.equal(type.oauth.hasClientSecret, true);
  assert.equal('clientSecret' in type.oauth, false);
  const listed = await b.handlers['tokenTypes:list'](b.event);
  assert.ok(!JSON.stringify(listed).includes('FAKE-CLIENT-SECRET'));
  const onDisk = fs.readFileSync(path.join(b.dir, 'token-sources.json'), 'utf8');
  assert.ok(!onDisk.includes('FAKE-CLIENT-SECRET'));
  // Editing without typing the secret again keeps it.
  const edited = await b.save({ ...b.base, name: 'Provider 2', oauth: b.oauth({ clientSecret: '' }) }, type.id);
  assert.equal(edited.ok, true, JSON.stringify(edited.problems));
  const token = await b.fetchToken(type.id);
  assert.equal(token.ok, true, JSON.stringify(token.problems));
});

test('client credentials: a token is fetched once and reused until it is within a minute of expiring, then fetched again', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth() });
  const first = await b.fetchToken(types[0].id);
  assert.equal(first.ok, true, JSON.stringify(first.problems));
  assert.match(first.token, /^AT-/);
  assert.ok(first.expiresAt > Date.now());
  const before = b.server.control.tokenCount;
  const again = await b.fetchToken(types[0].id);
  assert.equal(again.token, first.token);
  assert.equal(b.server.control.tokenCount, before);
  b.server.control.setTtl(30);
  await b.handlers['oauth:disconnect'](b.event, { tokenTypeId: types[0].id, environmentId: 'stg' });
  const short = await b.fetchToken(types[0].id);
  const renewed = await b.fetchToken(types[0].id);
  assert.notEqual(renewed.token, short.token);
});

test('code + PKCE: signs in through the browser stand-in, refreshes with the stored refresh token, and keeps each environment apart', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'code', authorizeUrl: `${b.server.url}/authorize`, clientSecret: '' }) });
  const id = types[0].id;
  b.server.control.setTtl(30);
  const first = await b.fetchToken(id);
  assert.equal(first.ok, true, JSON.stringify(first.problems));
  assert.equal(first.signIn, 'signed-in');
  assert.ok(b.prompts.some((p) => p.kind === 'redirect' && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(p.redirectUri)));
  const second = await b.fetchToken(id);
  assert.equal(second.ok, true);
  assert.equal(second.signIn, 'refreshed');
  assert.notEqual(second.token, first.token);
  const refreshRequests = b.server.requests.filter((r) => r.path === '/token' && r.form.grant_type === 'refresh_token');
  assert.equal(refreshRequests.length, 1);
  assert.ok(!fs.readFileSync(path.join(b.dir, 'token-sources.json'), 'utf8').includes(refreshRequests[0].form.refresh_token));
  assert.equal((await b.handlers['oauth:status'](b.event, { tokenTypeId: id, environmentId: 'prod' })).signedIn, false);
  const other = await b.fetchToken(id, 'prod');
  assert.equal(other.signIn, 'signed-in');
});

test('a refresh token the server no longer accepts is dropped and the user signs in again', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'code', authorizeUrl: `${b.server.url}/authorize`, clientSecret: '' }) });
  b.server.control.setTtl(30);
  const first = await b.fetchToken(types[0].id);
  assert.equal(first.signIn, 'signed-in');
  b.server.control.revokeAllRefresh();
  const next = await b.fetchToken(types[0].id);
  assert.equal(next.ok, true, JSON.stringify(next.problems));
  assert.equal(next.signIn, 'signed-in');
  assert.notEqual(next.token, first.token);
  assert.equal(b.server.requests.filter((r) => r.path === '/authorize').length, 2);
});

test('device code: the code is shown while waiting, and the token arrives once it is approved', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'device', deviceUrl: `${b.server.url}/device`, clientSecret: '' }) });
  const run = b.fetchToken(types[0].id);
  const wait = async () => { for (let i = 0; i < 100 && !b.prompts.some((p) => p.kind === 'device'); i += 1) await new Promise((r) => setTimeout(r, 20)); };
  await wait();
  const shown = b.prompts.find((p) => p.kind === 'device');
  assert.equal(shown.userCode, 'ABCD-1234');
  b.server.control.approveDevice();
  const result = await run;
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  assert.ok(b.prompts.some((p) => p.kind === 'done'));
});

test('cancelling a sign-in that is waiting ends it with a plain message', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'device', deviceUrl: `${b.server.url}/device`, clientSecret: '' }) });
  const run = b.fetchToken(types[0].id);
  for (let i = 0; i < 100 && !b.prompts.some((p) => p.kind === 'device'); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await b.handlers['oauth:cancel'](b.event, { tokenTypeId: types[0].id, environmentId: 'stg' })).ok, true);
  const result = await run;
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /cancelled/);
});

test('plain http to another computer needs a confirmation before the client secret is sent', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ tokenUrl: 'http://auth.example.invalid/token' }) });
  const result = await b.fetchToken(types[0].id);
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /unencrypted HTTP/);
});

test('disconnecting or deleting a token type forgets the sign-in', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'code', authorizeUrl: `${b.server.url}/authorize`, clientSecret: '' }) });
  const id = types[0].id;
  await b.fetchToken(id);
  assert.equal((await b.handlers['oauth:status'](b.event, { tokenTypeId: id, environmentId: 'stg' })).signedIn, true);
  await b.handlers['oauth:disconnect'](b.event, { tokenTypeId: id, environmentId: 'stg' });
  assert.equal((await b.handlers['oauth:status'](b.event, { tokenTypeId: id, environmentId: 'stg' })).signedIn, false);
  await b.fetchToken(id);
  await b.handlers['tokenTypes:save'](b.event, { id, config: null });
  assert.equal((await b.handlers['oauth:status'](b.event, { tokenTypeId: id, environmentId: 'stg' })).signedIn, false);
});

test('the OAuth client secret never leaves in a workspace or catalog export, even when token values are included', () => {
  const type = tokenTypes.normalize({ version: 3, types: [{ id: 'tt:1', name: 'Provider', mode: 'oauth', oauth: { flow: 'client_credentials', tokenUrl: 'https://a.example/t', clientId: 'c', clientSecret: 'FAKE-CLIENT-SECRET' } }] });
  assert.equal(type[0].oauth.clientSecret, 'FAKE-CLIENT-SECRET');
  for (const values of [null, {}]) assert.ok(!JSON.stringify(tokenTypes.exportRows(type, { stg: 'Staging' }, values)).includes('FAKE-CLIENT-SECRET'));
});

test('bad OAuth settings are explained and nothing is saved', async (t) => {
  const b = await boot(t);
  const bad = await b.save({ ...b.base, oauth: { flow: 'code', clientId: '', tokenUrl: 'ftp://x/t', scopes: 'a b' } });
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.length >= 2);
  const none = await b.save({ ...b.base, oauth: b.oauth({ clientSecret: '' }) });
  assert.match(none.problems.join(' '), /need a client secret/);
});

test('a send refreshes a token that is about to expire, and tells the window the new one; it never opens a browser', async (t) => {
  const b = await boot(t);
  const { types } = await b.save({ ...b.base, oauth: b.oauth({ flow: 'code', authorizeUrl: `${b.server.url}/authorize`, clientSecret: '' }) });
  const id = types[0].id;
  b.server.control.setTtl(30);
  const first = await b.fetchToken(id);
  const run = (extra = {}) => b.handlers['request:run'](b.event, {
    operation: { operationId: 'shop.get', revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'GET', pathTemplate: '/orders/{id}' },
    method: 'GET', url: `${b.server.url}/resource`, headers: {}, environmentId: 'stg', environmentName: 'Staging', token: first.token, confirmInsecure: true, oauthTokenTypeId: id, ...extra,
  });
  const sent = await run();
  assert.equal(sent.status, 200, JSON.stringify(sent.problems));
  assert.notEqual(sent.oauthToken, first.token);
  assert.ok(sent.oauthExpiresAt > Date.now());
  assert.equal(b.server.requests.filter((r) => r.path === '/resource').pop().headers.authorization, `Bearer ${sent.oauthToken}`);
  assert.equal(b.server.requests.filter((r) => r.path === '/authorize').length, 1);
  // When the refresh token has stopped working, the send stops with a plain message instead of opening a browser.
  b.server.control.revokeAllRefresh();
  const before = b.server.requests.filter((r) => r.path === '/resource').length;
  const lapsed = await run({ token: sent.oauthToken });
  assert.equal(lapsed.ok, false);
  assert.match(lapsed.problems[0], /sign-in has expired/);
  assert.equal(b.server.requests.filter((r) => r.path === '/authorize').length, 1);
  assert.equal(b.server.requests.filter((r) => r.path === '/resource').length, before);
});
