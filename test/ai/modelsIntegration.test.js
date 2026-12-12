// models:probe and the model settings through the real IPC handlers, against a small fake Ollama server on loopback.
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

test('probe classifies a chat model, an embedding-only model and an unknown model', async (t) => {
  const h = await boot(t);
  const chat = await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'chat-model' });
  assert.equal(chat.result.kind, 'chat-json');
  assert.equal(chat.message, '');
  const embed = await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'embed-model' });
  assert.equal(embed.result.kind, 'embedding-only');
  assert.match(embed.message, /only creates embeddings and cannot chat/);
  const both = await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'both-model' });
  assert.equal(both.result.kind, 'chat-json');
  assert.equal(both.result.embeddings, true);
  const unknown = await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'nope' });
  assert.equal(unknown.result.kind, 'unusable');
});

test('the probe sends only its fixed test texts', async (t) => {
  const h = await boot(t);
  await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'both-model' });
  const bodies = h.seen.filter((s) => s.path !== '/api/tags').map((s) => JSON.stringify(s.body));
  assert.ok(bodies.length >= 2);
  for (const body of bodies) assert.match(body, /connection test|Return exactly|Answer with JSON only/);
});

test('a loopback-only rule still holds: a probe against a remote local-provider address is refused', async (t) => {
  const h = await boot(t);
  const r = await h.call('models:probe', { provider: 'local', baseUrl: 'http://example.com:11434', model: 'chat-model' });
  assert.equal(r.ok, false);
  assert.match(r.problem, /localhost/);
});

test('saving an embedding-only model as the chat model is refused once it has been probed, and nothing is saved', async (t) => {
  const h = await boot(t);
  await h.call('models:probe', { provider: 'local', baseUrl: h.url, model: 'embed-model' });
  const refused = await h.call('docs:settings', { provider: 'local', baseUrl: h.url, chatModel: 'embed-model' });
  assert.equal(refused.ok, false);
  assert.match(refused.problem, /Choose it as the Embedding model/);
  const saved = await h.call('docs:get');
  assert.notEqual(saved.chatModel, 'embed-model');
  const ok = await h.call('docs:settings', { provider: 'local', baseUrl: h.url, chatModel: 'chat-model', embeddingModel: 'embed-model' });
  assert.equal(ok.ok, true);
  const after = await h.call('docs:get');
  assert.equal(after.chatModel, 'chat-model');
  assert.equal(after.embeddingModel, 'embed-model');
  assert.equal(after.model, 'chat-model');
  assert.equal(after.aiHealth.mode, 'hybrid');
});

test('with no embedding model, health reports lexical-only search', async (t) => {
  const h = await boot(t);
  await h.call('docs:settings', { provider: 'local', baseUrl: h.url, chatModel: 'chat-model', embeddingModel: '' });
  const got = await h.call('docs:get');
  assert.equal(got.aiHealth.mode, 'lexical-only');
  assert.equal(got.aiHealth.weights.semantic, 0);
});

test('a saved legacy embedding model is moved to the embedding slot when settings are read', async (t) => {
  const h = await boot(t);
  fs.writeFileSync(path.join(h.dir, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: h.url, model: 'nomic-embed-text' }));
  const got = await h.call('docs:get');
  assert.equal(got.chatModel, '');
  assert.equal(got.embeddingModel, 'nomic-embed-text');
  assert.equal(got.modelsMigrated, 'embedding-moved');
  assert.ok(got.aiHealth.messages.some((m) => /No chat model is selected/.test(m)));
});
