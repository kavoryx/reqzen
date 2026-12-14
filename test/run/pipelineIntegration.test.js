// Capture from one response and use it in the next request, through the real request:run pipeline with a stubbed network layer.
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
    if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async (req) => { sent.push(req); return reply; } };
    return original.call(this, request, ...args);
  };
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const event = { sender: {} };
  await handlers['snapshot:open'](event);
  const send = (operationId, extra = {}) => handlers['request:run'](event, {
    operation: operations.find((o) => o.operationId === operationId), method: operationId === 'shop.create' ? 'POST' : 'GET',
    url: `https://stg.example/orders${operationId === 'shop.get' ? '/{{$capture.orderId}}' : ''}`, headers: {}, environmentId: 'stg',
    environmentName: 'Staging', noAuth: true, ...extra,
  });
  const rule = (input) => handlers['captures:saveRule'](event, input);
  return { send, rule, sent, handlers, event, setReply: (r) => { reply = r; } };
}

test('a value captured from one response is used in the next request, and the preview shows it', async (t) => {
  const h = await boot(t);
  assert.equal((await h.rule({ name: 'orderId', source: 'body', path: 'data.id', operationId: 'shop.create', scope: 'run' })).ok, true);
  const first = await h.send('shop.create');
  assert.equal(first.status, 201);
  assert.deepEqual(first.captures.names, ['orderId']);
  assert.ok(!JSON.stringify(first.captures).includes('o-77'));
  const preview = await h.handlers['captures:preview'](h.event, { url: 'https://stg.example/orders/{{$capture.orderId}}', environmentId: 'stg' });
  assert.equal(preview.ok, true);
  assert.equal(preview.url, 'https://stg.example/orders/o-77');
  await h.send('shop.get');
  assert.equal(h.sent[1].url, 'https://stg.example/orders/o-77');
});

test('a value captured in one environment is not used in another, and nothing is sent', async (t) => {
  const h = await boot(t);
  await h.rule({ name: 'orderId', source: 'body', path: 'data.id', operationId: 'shop.create', scope: 'run' });
  await h.send('shop.create');
  const blocked = await h.send('shop.get', { environmentId: 'prod', environmentName: 'Prod', url: 'https://prod.example/orders/{{$capture.orderId}}' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.problems[0], /different environment/);
  assert.equal(h.sent.length, 1);
});

test('a request that was never captured for is refused with a reason', async (t) => {
  const h = await boot(t);
  const blocked = await h.send('shop.get');
  assert.equal(blocked.ok, false);
  assert.match(blocked.problems[0], /has not been captured yet/);
  assert.equal(h.sent.length, 0);
});

test('a secret capture reaches the network call but not history, the list or the preview', async (t) => {
  const h = await boot(t);
  await h.rule({ name: 'sessionKey', source: 'body', path: 'data.session', operationId: 'shop.create', scope: 'run', secret: true });
  const first = await h.send('shop.create');
  const listed = await h.handlers['captures:values'](h.event, { environmentId: 'stg' });
  assert.equal(listed.values[0].secret, true);
  assert.ok(!JSON.stringify(listed).includes('FAKE-SESSION-VALUE'));
  const preview = await h.handlers['captures:preview'](h.event, { url: 'https://stg.example/x', headers: { 'X-Session': '{{$capture.sessionKey}}' }, environmentId: 'stg' });
  assert.ok(!JSON.stringify(preview).includes('FAKE-SESSION-VALUE'));
  assert.equal(preview.items[0].secret, true);
  h.setReply({ status: 200, headers: {}, body: '{"ok":true}' });
  const second = await h.send('shop.get', { url: 'https://stg.example/orders/1', headers: { 'X-Session': '{{$capture.sessionKey}}' } });
  assert.equal(h.sent[1].headers['X-Session'], 'FAKE-SESSION-VALUE');
  const entry = h.handlers['history:get'](h.event, second.historyId).entry;
  assert.ok(!JSON.stringify(entry).includes('FAKE-SESSION-VALUE'));
  assert.ok(!JSON.stringify(h.handlers['history:get'](h.event, first.historyId).entry).includes('FAKE-SESSION-VALUE'));
  assert.ok(!JSON.stringify(first).includes('FAKE-SESSION-VALUE'));
});

test('dynamic values are filled in at send time; an unknown name stops the send', async (t) => {
  const h = await boot(t);
  const ok = await h.send('shop.get', { url: 'https://stg.example/orders/1', headers: { 'X-Request-Id': '{{$uuid}}' } });
  assert.equal(ok.status, 201);
  assert.match(h.sent[0].headers['X-Request-Id'], /^[0-9a-f-]{36}$/);
  const bad = await h.send('shop.get', { url: 'https://stg.example/orders/1', headers: { 'X-Id': '{{$nonsense}}' } });
  assert.equal(bad.ok, false);
  assert.match(bad.problems[0], /not a known dynamic value/);
  assert.equal(h.sent.length, 1);
});

test('REQZEN_SEED makes dynamic values repeat between sends', async (t) => {
  const before = process.env.REQZEN_SEED;
  process.env.REQZEN_SEED = '99';
  t.after(() => { if (before === undefined) delete process.env.REQZEN_SEED; else process.env.REQZEN_SEED = before; });
  const h = await boot(t);
  const headers = { 'X-Id': '{{$uuid}}' };
  await h.send('shop.get', { url: 'https://stg.example/orders/1', headers });
  await h.send('shop.get', { url: 'https://stg.example/orders/1', headers });
  assert.equal(h.sent[0].headers['X-Id'], h.sent[1].headers['X-Id']);
});

test('an ordinary request with no {{$...}} is sent exactly as before', async (t) => {
  const h = await boot(t);
  await h.send('shop.get', { url: 'https://stg.example/orders/5' });
  assert.equal(h.sent[0].url, 'https://stg.example/orders/5');
});
