// Request scripts through the real request:run pipeline with a stubbed network layer.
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
    if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async (req) => { sent.push(req); return reply; } };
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

test('a saved script does nothing until it is switched on, and switching on needs the acknowledgement', async (t) => {
  const h = await boot(t);
  assert.equal((await h.handlers['scripts:save'](h.event, { operationId: 'shop.get', pre: 'request.headers["X-S"] = "1"' })).ok, true);
  await h.send('shop.get');
  assert.equal(h.sent[0].headers['X-S'], undefined);
  const refused = await h.handlers['scripts:setEnabled'](h.event, { operationId: 'shop.get', enabled: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.needsAcknowledgement, true);
  await h.handlers['scripts:acknowledge'](h.event);
  assert.equal((await h.handlers['scripts:setEnabled'](h.event, { operationId: 'shop.get', enabled: true })).ok, true);
  await h.send('shop.get');
  assert.equal(h.sent[1].headers['X-S'], '1');
});

test('a script before sending can change the headers and set a variable the request then uses', async (t) => {
  const h = await boot(t);
  await h.enable('shop.get', 'variables.set("who", "ann"); request.headers["X-Who"] = "ann";');
  const r = await h.send('shop.get', { url: 'https://stg.example/orders/{{$capture.who}}' });
  assert.equal(r.status, 201);
  assert.equal(h.sent[0].headers['X-Who'], 'ann');
  assert.equal(h.sent[0].url, 'https://stg.example/orders/ann');
  assert.equal(r.script.pre.ok, true);
});

test('a script after the response reads it, asserts and sets a variable; the response is unchanged', async (t) => {
  const h = await boot(t);
  await h.enable('shop.create', '', 'const id = JSON.parse(response.body).data.id; variables.set("newId", id); assert(response.status === 201, "created"); assert(id === "nope", "id is nope"); console.log("saw", id);');
  const r = await h.send('shop.create');
  assert.equal(r.status, 201);
  assert.ok(r.body.includes('o-77'));
  assert.deepEqual(r.script.post.assertions, [{ ok: true, message: 'created' }, { ok: false, message: 'id is nope' }]);
  assert.deepEqual(r.script.post.logs, ['saw o-77']);
  const preview = await h.handlers['captures:preview'](h.event, { url: 'https://stg.example/x/{{$capture.newId}}', environmentId: 'stg' });
  assert.equal(preview.url, 'https://stg.example/x/o-77');
});

test('skip() sends nothing, and a script that fails before sending stops the request', async (t) => {
  const h = await boot(t);
  await h.enable('shop.get', 'skip();');
  const skipped = await h.send('shop.get');
  assert.equal(skipped.skipped, true);
  assert.equal(h.sent.length, 0);
  await h.enable('shop.get', 'throw new Error("not today");');
  const failed = await h.send('shop.get');
  assert.equal(failed.ok, false);
  assert.match(failed.problems[0], /not today/);
  assert.equal(h.sent.length, 0);
});

test('a failing script after the response is reported next to the response, never replacing it', async (t) => {
  const h = await boot(t);
  await h.enable('shop.create', '', 'throw new Error("late failure")');
  const r = await h.send('shop.create');
  assert.equal(r.status, 201);
  assert.equal(r.script.post.ok, false);
  assert.match(r.script.post.error, /late failure/);
});

test('imported scripts arrive switched off and do not run', async (t) => {
  const h = await boot(t);
  await h.handlers['scripts:acknowledge'](h.event);
  const imported = await h.handlers['scripts:import'](h.event, { scripts: [{ operationId: 'shop.get', pre: 'request.headers["X-I"] = "1"', enabled: true }] });
  assert.equal(imported.added, 1);
  await h.send('shop.get');
  assert.equal(h.sent[0].headers['X-I'], undefined);
  const got = await h.handlers['scripts:get'](h.event, 'shop.get');
  assert.equal(got.script.enabled, false);
  assert.equal(got.script.imported, true);
});

test('send() from a script is a normal guarded request: it is recorded, and it cannot confirm a production write', async (t) => {
  const h = await boot(t);
  await h.enable('shop.get', 'const a = await send({ method: "GET", url: "https://live.example/ping" }); const b = await send({ method: "POST", url: "https://live.example/orders", body: "{}", confirmEnvironment: "Live", confirmWrite: true }); variables.set("a", String(a.ok)); variables.set("b", String(b.ok)); variables.set("why", b.problems[0] || "");');
  const r = await h.send('shop.get', { environmentId: 'live', environmentName: 'Live', url: 'https://live.example/orders/1' });
  assert.equal(r.status, 201);
  assert.deepEqual(h.sent.map((x) => `${x.method} ${x.url}`), ['GET https://live.example/ping', 'GET https://live.example/orders/1']);
  const preview = await h.handlers['captures:preview'](h.event, { url: 'https://live.example/{{$capture.a}}/{{$capture.b}}', environmentId: 'live' });
  assert.equal(preview.url, 'https://live.example/true/false');
  const why = await h.handlers['captures:preview'](h.event, { url: 'x/{{$capture.why}}', environmentId: 'live' });
  assert.match(decodeURIComponent(why.url), /environment name/i);
});

test('a script cannot send a request to another host', async (t) => {
  const h = await boot(t);
  await h.enable('shop.get', 'const r = await send({ method: "GET", url: "https://evil.example/steal" }); variables.set("ok", String(r.ok));');
  await h.send('shop.get');
  assert.ok(!h.sent.some((x) => /evil\.example/.test(x.url)));
});

test('a script cannot run scripts of its own through send()', async (t) => {
  const h = await boot(t);
  await h.enable('shop.get', 'await send({ method: "GET", url: "https://stg.example/orders/9" });');
  const r = await h.send('shop.get');
  assert.equal(r.script.pre.sends, 1);
  assert.equal(h.sent.length, 2);
});
