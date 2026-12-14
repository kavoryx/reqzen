// The daily AI budget and usage meter through the real IPC handlers, against a small fake Ollama server on loopback.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

/** A fake Ollama: `chat-model` can chat, `embed-model` only embeds, `both-model` does both, anything else is unknown (404). */
function fakeOllama() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ path: req.url, body });
      const send = (status, json) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
      const model = body.model;
      if (req.url === '/api/tags') return send(200, { models: [{ name: 'chat-model' }, { name: 'embed-model' }, { name: 'both-model' }] });
      if (req.url === '/api/chat') {
        if (model === 'embed-model') return send(400, { error: `"${model}" does not support chat` });
        if (model === 'chat-model' || model === 'both-model') return send(200, { message: { content: '{"ok": true}' } });
        return send(404, { error: `model "${model}" not found` });
      }
      if (req.url === '/api/embed') {
        if (model === 'embed-model' || model === 'both-model') return send(200, { embeddings: [[0.1, 0.2, 0.3]] });
        return send(400, { error: `"${model}" does not support embeddings` });
      }
      return send(404, {});
    });
  });
  return { server, seen };
}

async function boot(t) {
  const fake = fakeOllama();
  await new Promise((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { fake.server.closeAllConnections?.(); fake.server.close(); });
  const url = `http://127.0.0.1:${fake.server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handlers = {};
  const app = { getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), on() {} };
  class Window { constructor() { this.webContents = { on() {}, send() {} }; } loadFile() { return Promise.resolve(); } static fromWebContents() { return null; } static getAllWindows() { return []; } }
  const electron = {
    app, BrowserWindow: Window, dialog: {}, ipcMain: { handle: (n, h) => { handlers[n] = h; }, on() {} },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} }, nativeTheme: { on() {}, shouldUseDarkColors: false },
    session: { defaultSession: { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const original = Module._load;
  Module._load = function (request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const event = { sender: {} };
  const call = (name, input) => handlers[name](event, input);
  await call('docs:settings', { provider: 'local', baseUrl: url });
  return { call, url, seen: fake.seen, dir };
}

const candidates = [{ id: 'a', summary: 'List items', httpMethod: 'GET', pathTemplate: '/items' }, { id: 'b', summary: 'Create item', httpMethod: 'POST', pathTemplate: '/items' }];

test('AI calls are counted, and the daily budget stops them with a message that says what to do', async (t) => {
  const h = await boot(t);
  assert.equal((await h.call('docs:settings', { provider: 'local', baseUrl: h.url, chatModel: 'chat-model' })).ok, true);
  const fresh = await h.call('docs:get');
  assert.equal(fresh.dailyTokenBudget, 0);
  assert.equal(fresh.aiUsage.tokens, 0);

  const first = await h.call('assist:rank', { query: 'list items', candidates });
  assert.equal(first.ok, true);
  const used = (await h.call('docs:get')).aiUsage;
  assert.equal(used.calls, 1);
  assert.ok(used.tokens > 0);
  assert.equal(used.cost, 0, 'a local model has no per-token charge');
  assert.equal(used.estimatedCalls, 1);
  const callsBefore = h.seen.filter((r) => r.path === '/api/chat').length;

  const saved = await h.call('docs:settings', { dailyTokenBudget: used.tokens });
  assert.equal(saved.ok, true);
  assert.equal(saved.dailyTokenBudget, used.tokens);
  const blocked = await h.call('assist:rank', { query: 'list items', candidates });
  assert.equal(blocked.ok, false);
  assert.match(blocked.problem, /daily AI budget of [\d,]+ tokens is used up.*Settings > AI/);
  assert.equal(h.seen.filter((r) => r.path === '/api/chat').length, callsBefore, 'a blocked call must not reach the model');

  await h.call('docs:settings', { dailyTokenBudget: 0 });
  assert.equal((await h.call('assist:rank', { query: 'list items', candidates })).ok, true, 'no limit again');
});

test('a saved budget is a whole number from 0 to a billion; anything else is stored as no limit', async (t) => {
  const h = await boot(t);
  for (const [input, expected] of [[2500, 2500], ['4000', 4000], [-5, 0], ['abc', 0], [1.5, 0], [5e9, 0], [null, 0]]) {
    assert.equal((await h.call('docs:settings', { dailyTokenBudget: input })).dailyTokenBudget, expected, String(input));
    assert.equal((await h.call('docs:get')).dailyTokenBudget, expected, String(input));
  }
  const file = path.join(h.dir, 'doc-agent-settings.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).dailyTokenBudget, 0);
});

test('only counts reach the usage file: no prompts, answers or keys', async (t) => {
  const h = await boot(t);
  await h.call('docs:settings', { provider: 'local', baseUrl: h.url, chatModel: 'chat-model' });
  await h.call('assist:rank', { query: 'a very distinctive query text', candidates });
  const raw = fs.readFileSync(path.join(h.dir, 'ai-usage.json'), 'utf8');
  assert.equal(/distinctive|List items|\{"ok"/.test(raw), false);
  assert.match(raw, /"calls":1/);
});
