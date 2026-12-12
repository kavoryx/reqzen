// Timeout and retry through the real request:run pipeline with a stubbed network layer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

async function boot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-capture-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.json');
  const operations = [
    { operationId: 'shop.create', revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'POST', pathTemplate: '/orders' },
    { operationId: 'shop.get', revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'GET', pathTemplate: '/orders/{id}' },
  ];
  fs.writeFileSync(file, JSON.stringify({
    format: 'api-explorer-snapshot', formatVersion: 1, services: [{ serviceId: 's1', name: 'Shop' }],
    environments: [
      { environmentId: 'stg', name: 'Staging', baseUrl: 'https://stg.example', enabled: true, production: false },
      { environmentId: 'prod', name: 'Prod', baseUrl: 'https://prod.example', enabled: true, production: false },
      { environmentId: 'live', name: 'Live', baseUrl: 'https://live.example', enabled: true, production: true },
    ], operations,
  }));
  const sent = [];
  let reply = { status: 201, headers: { Location: '/orders/77' }, body: '{"data":{"id":"o-77","session":"FAKE-SESSION-VALUE"}}' };
  const handlers = {};
  const http = require('../../lib/httpRun');
  const app = { getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), on() {} };
  class Window { constructor() { this.webContents = { on() {} }; } loadFile() { return Promise.resolve(); } static fromWebContents() { return null; } }
  const electron = {
    app, BrowserWindow: Window, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) },
    ipcMain: { handle: (n, h) => { handlers[n] = h; }, on() {} }, Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    nativeTheme: { on() {}, shouldUseDarkColors: false },
    session: { defaultSession: { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const original = Module._load;
  Module._load = function (request, ...args) {
    if (request === 'electron') return electron;
    if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async (req) => { sent.push(req); return typeof reply === 'function' ? reply(req, sent.length) : reply; } };
    return original.call(this, request, ...args);
  };
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const event = { sender: {} };
  await handlers['snapshot:open'](event);
  const send = (operationId, extra = {}) => handlers['request:run'](event, {
    operation: operations.find((o) => o.operationId === operationId), method: operationId === 'shop.create' ? 'POST' : 'GET',
    url: `https://stg.example/orders${operationId === 'shop.get' ? '/1' : ''}`, headers: {}, environmentId: 'stg',
    environmentName: 'Staging', noAuth: true, ...extra,
  });
  const rule = (input) => handlers['captures:saveRule'](event, input);
  const enable = async (operationId, pre, post) => {
    assert.equal((await handlers['scripts:save'](event, { operationId, pre, post })).ok, true);
    await handlers['scripts:acknowledge'](event);
    return handlers['scripts:setEnabled'](event, { operationId, enabled: true });
  };
  return { send, rule, sent, handlers, event, enable, setReply: (r) => { reply = r; } };
}

const answers = (...statuses) => (_req, n) => ({ status: statuses[Math.min(n, statuses.length) - 1], headers: {}, body: '{}' });

test('a GET that gets a temporary failure is tried again, and the retries are listed in the result', async (t) => {
  const h = await boot(t);
  h.setReply(answers(503, 200));
  const r = await h.send('shop.get', { retries: 1 });
  assert.equal(r.status, 200);
  assert.equal(h.sent.length, 2);
  assert.equal(r.retries.length, 1);
  assert.equal(r.retries[0].reason, 'status 503');
});

test('a POST is not repeated unless that is asked for', async (t) => {
  const h = await boot(t);
  h.setReply(answers(503, 201));
  const once = await h.send('shop.create', { retries: 2 });
  assert.equal(once.status, 503);
  assert.equal(h.sent.length, 1);
  assert.equal(once.retries, undefined);
  h.sent.length = 0;
  h.setReply(answers(503, 201));
  const again = await h.send('shop.create', { retries: 1, retryNonIdempotent: true });
  assert.equal(again.status, 201);
  assert.equal(h.sent.length, 2);
});

test('the timeout from the request is handed to the network layer; with none the default applies', async (t) => {
  const h = await boot(t);
  await h.send('shop.get', { timeoutMs: 4500 });
  assert.equal(h.sent[0].timeoutMs, 4500);
  await h.send('shop.get');
  assert.equal(h.sent[1].timeoutMs, 30000);
});

test('a request with no retries asked for is sent once, whatever happens', async (t) => {
  const h = await boot(t);
  h.setReply(answers(503));
  const r = await h.send('shop.get');
  assert.equal(r.status, 503);
  assert.equal(h.sent.length, 1);
});

test('cookies are kept per environment, sent only to the same origin, and a user-set Cookie header is refused by policy', async (t) => {
  const b = await boot(t);
  b.setReply({ status: 200, headers: {}, setCookies: ['sid=FAKE-COOKIE-VALUE-1; Path=/; HttpOnly'], body: '{}' });
  await b.send('shop.get');
  b.setReply({ status: 200, headers: {}, body: '{}' });
  const again = await b.send('shop.get');
  assert.equal(again.ok, true, JSON.stringify(again).slice(0, 400));
  assert.equal(b.sent[1].headers.Cookie, 'sid=FAKE-COOKIE-VALUE-1');
  const other = await b.send('shop.get', { environmentId: 'prod', environmentName: 'Prod', url: 'https://prod.example/orders/1' });
  assert.equal(other.ok, true, JSON.stringify(other.problems));
  assert.equal(b.sent[2].headers.Cookie, undefined);
  const mine = await b.send('shop.get', { headers: { cookie: 'mine=1' } });
  assert.equal(mine.ok, false);
  assert.equal(b.sent.length, 3);
  const listed = await b.handlers['cookies:list'](b.event, 'stg');
  assert.equal(listed.cookies.length, 1);
  assert.ok(!JSON.stringify(listed).includes('FAKE-COOKIE-VALUE-1'));
  assert.equal((await b.handlers['cookies:clear'](b.event, 'stg')).cleared, 1);
  await b.send('shop.get');
  assert.equal(b.sent[3].headers.Cookie, undefined);
});

test('a CSV run sends one request per row, each using that row\'s values, and stops on the first failure', async (t) => {
  const b = await boot(t);
  b.setReply((req) => (req.url.endsWith('/orders/16') ? { status: 404, headers: {}, body: '{"error":"nope"}' } : { status: 200, headers: {}, body: '{}' }));
  const parsed = await b.handlers['runner:parse'](b.event, { text: 'orderId\n15\n16\n17\n', format: 'csv' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.total, 3);
  const run = { operation: { operationId: 'shop.get', revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'GET', pathTemplate: '/orders/{id}' }, method: 'GET', url: 'https://stg.example/orders/{{$capture.orderId}}', headers: {}, environmentId: 'stg', environmentName: 'Staging', noAuth: true };
  const started = await b.handlers['runner:start'](b.event, { run, dataId: parsed.dataId, stopOnFailure: true });
  assert.equal(started.ok, true);
  await require('node:timers/promises').setTimeout(50);
  for (let i = 0; i < 100; i += 1) {
    const { job } = await b.handlers['runner:status'](b.event);
    if (job.status !== 'running') break;
    await require('node:timers/promises').setTimeout(20);
  }
  const { job } = await b.handlers['runner:status'](b.event);
  assert.equal(job.status, 'stopped');
  assert.deepEqual(b.sent.map((r) => r.url), ['https://stg.example/orders/15', 'https://stg.example/orders/16']);
  assert.deepEqual(job.results.map((r) => [r.status, r.ok]), [[200, true], [404, false]]);
  assert.equal(job.stoppedAt, 2);
  const history = await b.handlers['history:list'](b.event, {});
  assert.equal((history.items || history.entries || []).length, 0);
});
test('data that cannot be used is explained and nothing is sent', async (t) => {
  const b = await boot(t);
  const bad = await b.handlers['runner:parse'](b.event, { text: '1bad\n1', format: 'csv' });
  assert.equal(bad.ok, false);
  const missing = await b.handlers['runner:start'](b.event, { run: {}, dataId: 'rows-none' });
  assert.equal(missing.ok, false);
  assert.equal(b.sent.length, 0);
});

// Request authentication (S66) through the real pipeline.
const crypto = require('node:crypto');
const requestAuth = require('../../lib/auth');
const { signV4 } = require('../../lib/auth/signing');

const getItem = (b, signing, extra = {}) => b.send('shop.get', { signing, ...extra });
const historyText = async (b) => JSON.stringify(await b.handlers['history:list'](b.event, {}));

test('Basic: the header is added at send time and neither the password nor its base64 form is kept anywhere', async (t) => {
  const b = await boot(t);
  b.setReply({ status: 200, headers: {}, body: '{"echo":"pass-4-FAKE-PASSWORD"}' });
  const result = await getItem(b, { type: 'basic', username: 'robot', password: 'pass-4-FAKE-PASSWORD' }, { token: 'should-not-be-sent', noAuth: false });
  assert.equal(result.status, 200, JSON.stringify(result.problems));
  assert.equal(b.sent[0].headers.Authorization, `Basic ${Buffer.from('robot:pass-4-FAKE-PASSWORD').toString('base64')}`);
  const everything = JSON.stringify(result) + await historyText(b);
  assert.ok(!everything.includes('pass-4-FAKE-PASSWORD'), 'password leaked: ' + everything.slice(Math.max(0, everything.indexOf('pass-4-FAKE-PASSWORD') - 80), everything.indexOf('pass-4-FAKE-PASSWORD') + 60));
  assert.ok(!everything.includes(Buffer.from('robot:pass-4-FAKE-PASSWORD').toString('base64')), 'base64 leaked');
  assert.ok(!everything.includes('should-not-be-sent'), 'token leaked');
});

test('API key: header, query and cookie placements reach the server, and the key is not in the visible address or history', async (t) => {
  const b = await boot(t);
  await getItem(b, { type: 'apikey', placement: 'header', name: 'X-API-Key', value: 'key-1-FAKE-KEY' });
  assert.equal(b.sent[0].headers['X-API-Key'], 'key-1-FAKE-KEY');
  const q = await getItem(b, { type: 'apikey', placement: 'query', name: 'api_key', value: 'key-2-FAKE-KEY' });
  assert.match(b.sent[1].url, /\?api_key=key-2-FAKE-KEY$/);
  assert.ok(!JSON.stringify(q).includes('key-2-FAKE-KEY'));
  await getItem(b, { type: 'apikey', placement: 'cookie', name: 'apikey', value: 'key3FAKEKEY' });
  assert.equal(b.sent[2].headers.Cookie, 'apikey=key3FAKEKEY');
  const text = await historyText(b);
  for (const secret of ['key-1-FAKE-KEY', 'key-2-FAKE-KEY', 'key3FAKEKEY']) assert.ok(!text.includes(secret), `${secret} leaked`);
});

test('API key in a cookie joins the environment cookies instead of replacing them', async (t) => {
  const b = await boot(t);
  b.setReply({ status: 200, headers: {}, setCookies: ['sid=session-FAKE-VALUE; Path=/'], body: '{}' });
  await getItem(b, { type: 'apikey', placement: 'header', name: 'X-API-Key', value: 'key-1-FAKE-KEY' });
  b.setReply({ status: 200, headers: {}, body: '{}' });
  await getItem(b, { type: 'apikey', placement: 'cookie', name: 'apikey', value: 'key3FAKEKEY' });
  assert.equal(b.sent[1].headers.Cookie, 'sid=session-FAKE-VALUE; apikey=key3FAKEKEY');
});

test('AWS Signature V4: the Authorization header verifies, and every retry is signed again', async (t) => {
  const b = await boot(t);
  const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' };
  b.setReply((_req, n) => (n === 1 ? { status: 503, headers: {}, body: '{}' } : { status: 200, headers: {}, body: '{}' }));
  const result = await getItem(b, { type: 'sigv4', ...credentials }, { retries: 1 });
  assert.equal(result.status, 200, JSON.stringify(result.problems));
  assert.equal(b.sent.length, 2);
  for (const req of b.sent) {
    const stamp = req.headers['X-Amz-Date'];
    assert.match(stamp, /^\d{8}T\d{6}Z$/);
    const date = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
    const expected = signV4({ method: req.method, url: req.url, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/^(authorization|x-amz-date)$/i.test(k))), body: req.body, now: date }, credentials);
    assert.equal(req.headers.Authorization, expected.headers.Authorization);
  }
  assert.ok(!(JSON.stringify(result) + await historyText(b)).includes('wJalrXUtnFEMI'));
});

test('Digest: the first request carries no credentials, the answer to the challenge is sent once, and a server that does not ask is left alone', async (t) => {
  const b = await boot(t);
  const challenge = 'Digest realm="testrealm@host.com", qop="auth", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="op-FAKE"';
  b.setReply((req) => (req.headers.Authorization ? { status: 200, headers: {}, body: '{"ok":true}' } : { status: 401, headers: { 'www-authenticate': challenge }, body: '{}' }));
  const result = await getItem(b, { type: 'digest', username: 'Mufasa', password: 'Circle-FAKE-Life' });
  assert.equal(result.status, 200, JSON.stringify(result.problems));
  assert.equal(b.sent.length, 2);
  assert.equal(b.sent[0].headers.Authorization, undefined);
  const header = b.sent[1].headers.Authorization;
  assert.match(header, /^Digest username="Mufasa", realm="testrealm@host\.com"/);
  const cnonce = /cnonce="([^"]+)"/.exec(header)[1];
  const ha1 = crypto.createHash('md5').update('Mufasa:testrealm@host.com:Circle-FAKE-Life').digest('hex');
  const ha2 = crypto.createHash('md5').update('GET:/orders/1').digest('hex');
  const response = crypto.createHash('md5').update(`${ha1}:dcd98b7102dd2f0e8b11d0f600bfb0c093:00000001:${cnonce}:auth:${ha2}`).digest('hex');
  assert.ok(header.includes(`response="${response}"`));
  assert.ok(!(JSON.stringify(result) + await historyText(b)).includes('Circle-FAKE-Life'));
  // A server that answers 200 straight away is sent one request only; one that answers 401 without a challenge is not retried.
  b.sent.length = 0;
  b.setReply({ status: 200, headers: {}, body: '{}' });
  await getItem(b, { type: 'digest', username: 'u', password: 'p' });
  assert.equal(b.sent.length, 1);
  b.sent.length = 0;
  b.setReply({ status: 401, headers: { 'www-authenticate': 'Bearer realm="x"' }, body: '{}' });
  const plain = await getItem(b, { type: 'digest', username: 'u', password: 'p' });
  assert.equal(plain.status, 401);
  assert.equal(b.sent.length, 1);
});

test('incomplete authentication settings stop the send with a plain message, and nothing goes out', async (t) => {
  const b = await boot(t);
  const result = await getItem(b, { type: 'sigv4', accessKeyId: 'AKID' });
  assert.equal(result.ok, false);
  assert.match(result.problems.join(' '), /secret access key/);
  const bad = await getItem(b, { type: 'apikey', placement: 'header', name: 'Host', value: 'x' });
  assert.match(bad.problems.join(' '), /cannot be set/);
  assert.equal(b.sent.length, 0);
});
