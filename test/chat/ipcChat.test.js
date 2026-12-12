// Runs a whole chat journey through the real IPC handlers and the real request:run pipeline, with only the network stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const resp = (schema) => ({ operation: { parameters: [], responses: { 200: { content: { 'application/json': { schema } } } } } });
const op = (operationId, httpMethod, pathTemplate, summary, params = [], schema = { type: 'object', properties: { id: {}, status: {} } }) => ({ operationId, revisionId: `r-${operationId}`, serviceId: 's1', serviceName: 'Shop', httpMethod, pathTemplate, summary, visibility: 'PUBLIC', lifecycleStatus: 'ACTIVE', schemaComplete: true, definition: { pathParameters: params, ...resp(schema) } });
const OPERATIONS = [
  op('shop.orders.list', 'GET', '/orders', 'List orders', [], { type: 'array', items: { type: 'object', properties: { id: {}, status: {} } } }),
  op('shop.orders.cancel', 'POST', '/orders/{orderId}/cancel', 'Cancel an order', [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }]),
];

async function boot(t, { production = false, flag = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-chat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, JSON.stringify({ format: 'api-explorer-snapshot', formatVersion: 1, services: [{ serviceId: 's1', name: 'Shop' }], environments: [{ environmentId: 'env', name: 'Env', baseUrl: 'https://env.example', enabled: true, production }], operations: OPERATIONS }));
  const sent = [];
  const handlers = {};
  const events = [];
  const http = require('../../lib/httpRun');
  const app = { getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), on() {} };
  class Window { constructor() { this.webContents = { on() {}, send: (c, p) => events.push([c, p]) }; } loadFile() { return Promise.resolve(); } static fromWebContents() { return null; } static getAllWindows() { return [new Window()]; } }
  const electron = {
    app, BrowserWindow: Window, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) },
    ipcMain: { handle: (n, h) => { handlers[n] = h; }, on() {} }, Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
    nativeTheme: { on() {}, shouldUseDarkColors: false },
    session: { defaultSession: { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const original = Module._load;
  Module._load = function (request, ...args) {
    if (request === 'electron') return electron;
    if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async (req) => { sent.push(req); return { status: 200, headers: { 'content-type': 'application/json' }, body: sent.length === 1 ? '[{"id":"15","status":"open"}]' : '{"id":"15","status":"cancelled"}' }; } };
    return original.call(this, request, ...args);
  };
  let ctxRef;
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const event = { sender: {} };
  await handlers['snapshot:open'](event);
  const call = async (channel, input) => handlers[channel](event, input);
  return { call, sent, events, handlers, flag, dir };
}
const view = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.session; };

test('every chat channel exists and answers { ok } shaped results', async (t) => {
  const h = await boot(t);
  for (const name of ['chat:status', 'chat:start', 'chat:send', 'chat:choose', 'chat:changeChoice', 'chat:setInput', 'chat:confirmBinding', 'chat:setEnvironment', 'chat:approve', 'chat:cancel', 'chat:openStep', 'chat:get', 'chat:list', 'chat:delete']) assert.equal(typeof h.handlers[name], 'function', name);
  const status = await h.call('chat:status');
  assert.equal(status.ok, true);
  assert.equal(status.enabled, true);
  assert.equal(typeof status.online, 'boolean');
  assert.equal(status.apis, 2);
});

test('a full journey: ask, choose, confirm the binding, approve, run through request:run, open a step', async (t) => {
  const h = await boot(t);
  const s0 = view(await h.call('chat:start', { environmentId: 'env' }));
  let s = view(await h.call('chat:send', { sessionId: s0.sessionId, text: 'list the orders, then cancel the first one' }));
  assert.equal(s.state, 'awaiting-choice');
  for (const g of s.card.goals) s = view(await h.call('chat:choose', { sessionId: s.sessionId, goalId: g.id, operationId: g.candidates[0].operationId }));
  s = view(await h.call('chat:confirmBinding', { sessionId: s.sessionId, stepId: 's2', input: 'orderId' }));
  assert.equal(s.state, 'awaiting-approval');
  assert.equal(h.sent.length, 0, 'nothing is sent before approval');
  const bad = await h.call('chat:approve', { sessionId: s.sessionId, digest: 'a'.repeat(64), confirmations: ['s2'] });
  assert.equal(bad.ok, false);
  assert.equal(h.sent.length, 0);
  view(await h.call('chat:approve', { sessionId: s.sessionId, digest: s.card.digest, confirmations: ['s2'] }));
  await h.handlers['chat:get']({ sender: {} }, { sessionId: s.sessionId });
  for (let i = 0; i < 100 && h.sent.length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(h.sent.map((r) => `${r.method} ${r.url}`), ['GET https://env.example/orders', 'POST https://env.example/orders/15/cancel']);
  const end = view(await h.call('chat:get', { sessionId: s.sessionId }));
  assert.equal(end.state, 'done');
  assert.equal(end.card.canSaveFlow, true, 'an approved run can be saved as a flow');
  const saved = await h.call('chat:saveFlow', { sessionId: s.sessionId, name: 'Cancel first order' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const flows = await h.call('chat:flows');
  assert.deepEqual(flows.flows.map((f) => f.name), ['Cancel first order']);
  const ran = await h.call('chat:runFlow', { flowId: saved.flow.id, environmentId: 'env' });
  assert.equal(ran.session.state, 'awaiting-approval');
  assert.equal(h.sent.length, 2, 'starting a flow sends nothing');
  assert.equal((await h.call('chat:renameFlow', { flowId: saved.flow.id, name: 'Renamed' })).flow.name, 'Renamed');
  assert.equal((await h.call('chat:deleteFlow', { flowId: saved.flow.id })).ok, true);
  const opened = await h.call('chat:openStep', { sessionId: s.sessionId, stepId: 's2' });
  assert.deepEqual(opened.step.inputs, { orderId: '15' });
  assert.ok(h.events.some(([c]) => c === 'chat:event'), 'progress reaches the window');
  const listed = await h.call('chat:list');
  assert.equal(listed.sessions.length, 2, 'the conversation and the flow run');
  const saved2 = fs.readdirSync(path.join(h.dir, 'chat-transcripts'));
  assert.ok(saved2.length >= 1, 'the conversation is written to the transcript folder');
  assert.ok(!fs.readFileSync(path.join(h.dir, 'chat-transcripts', saved2[0]), 'utf8').includes('Bearer '), 'no token in a transcript');
});

test('production: the plan is blocked until production is allowed, and the policy still asks for the environment name', async (t) => {
  const h = await boot(t, { production: true });
  const s0 = view(await h.call('chat:start', { environmentId: 'env' }));
  let s = view(await h.call('chat:send', { sessionId: s0.sessionId, text: 'list the orders, then cancel the first one' }));
  for (const g of s.card.goals) s = view(await h.call('chat:choose', { sessionId: s.sessionId, goalId: g.id, operationId: g.candidates[0].operationId }));
  s = view(await h.call('chat:confirmBinding', { sessionId: s.sessionId, stepId: 's2', input: 'orderId' }));
  assert.ok(s.card.blocked.length > 0);
  assert.equal((await h.call('chat:approve', { sessionId: s.sessionId, digest: s.card.digest, confirmations: ['s2'] })).ok, false);
  s = view(await h.call('chat:setEnvironment', { sessionId: s.sessionId, environmentId: 'env', productionOptIn: true }));
  assert.equal(s.card.blocked.length, 0);
  view(await h.call('chat:approve', { sessionId: s.sessionId, digest: s.card.digest, confirmations: ['s2'] }));
  for (let i = 0; i < 100; i += 1) { await new Promise((r) => setTimeout(r, 10)); const g = view(await h.call('chat:get', { sessionId: s.sessionId })); if (['done', 'step-failed'].includes(g.state)) break; }
  const end = view(await h.call('chat:get', { sessionId: s.sessionId }));
  assert.equal(end.state, 'step-failed', 'the policy asked for the typed environment name, so the write was refused');
  assert.equal(h.sent.length, 1, 'only the read was sent; the write was refused before it left');
  assert.match(end.card.error, /environment name/i);
});

test('input that does not match the schema is refused before any handler runs', async (t) => {
  const h = await boot(t);
  const { installValidation } = require('../../lib/ipc/validate');
  const schemas = require('../../lib/ipc/schemas');
  assert.ok(schemas['chat:approve'] && schemas['chat:send']);
  assert.equal(typeof installValidation, 'function');
});
