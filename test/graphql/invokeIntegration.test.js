// Runs GraphQL requests through the real IPC pipeline (request:run) with a stubbed network layer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

async function boot(t, { production }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-gql-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.json');
  const operations = ['query', 'mutation'].map((type) => ({
    operationId: `shop.${type}.thing`, revisionId: 'r1', serviceId: 's1', serviceName: 'Shop', httpMethod: 'POST',
    pathTemplate: '/graphql', protocol: 'graphql', operationType: type, graphql: { field: 'thing', operationKey: `${type}.thing` },
  }));
  fs.writeFileSync(file, JSON.stringify({
    format: 'api-explorer-snapshot', formatVersion: 1, services: [{ serviceId: 's1', name: 'Shop' }],
    environments: [{ environmentId: 'env', name: 'Env', baseUrl: 'https://env.example', enabled: true, production }], operations,
  }));
  const sent = [];
  let reply = { status: 200, headers: {}, body: '{"data":{"thing":1}}' };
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
    if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async (req) => { sent.push(req); return typeof reply === 'function' ? reply(req) : reply; } };
    return original.call(this, request, ...args);
  };
  try { delete require.cache[require.resolve('../../main')]; require('../../main'); await new Promise((r) => setImmediate(r)); } finally { Module._load = original; }
  const event = { sender: {} };
  await handlers['snapshot:open'](event);
  const run = (type, query, extra = {}) => handlers['request:run'](event, {
    operation: operations.find((o) => o.operationType === type), method: 'POST', url: 'https://env.example/graphql', headers: {},
    body: { mode: 'graphql', query, variables: '{"password":"hunter2","id":7}', operationName: 'Thing' },
    environmentId: 'env', environmentName: 'Env', noAuth: true, ...extra,
  });
  const cancel = (runId) => handlers['request:cancel'](event, { runId });
  return { run, cancel, sent, setReply: (r) => { reply = r; }, history: (id) => handlers['history:get'](event, id).entry };
}

test('a query posts {query, variables, operationName} as JSON and needs no confirmation in production', async (t) => {
  const h = await boot(t, { production: true });
  const r = await h.run('query', 'query Thing { thing }');
  assert.equal(r.status, 200);
  assert.equal(r.resultClass, 'success');
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].method, 'POST');
  assert.equal(h.sent[0].url, 'https://env.example/graphql');
  const payload = JSON.parse(h.sent[0].body);
  assert.equal(payload.query, 'query Thing { thing }');
  assert.deepEqual(payload.variables, { password: 'hunter2', id: 7 });
  assert.equal(payload.operationName, 'Thing');
  assert.match(Object.entries(h.sent[0].headers).find(([k]) => k.toLowerCase() === 'content-type')[1], /^application\/json/);
});

test('a mutation in production is refused until the environment name is typed', async (t) => {
  const h = await boot(t, { production: true });
  const blocked = await h.run('mutation', 'mutation Thing { thing }');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.resultClass, 'policy-blocked');
  assert.match(blocked.problems[0], /Type the environment name/);
  assert.equal(h.sent.length, 0);
  const allowed = await h.run('mutation', 'mutation Thing { thing }', { confirmEnvironment: 'Env' });
  assert.equal(allowed.status, 200);
  assert.equal(h.sent.length, 1);
});

test('a query operation edited into a mutation still needs the confirmation', async (t) => {
  const h = await boot(t, { production: true });
  const blocked = await h.run('query', 'mutation Thing { wipe }');
  assert.equal(blocked.ok, false);
  assert.equal(h.sent.length, 0);
});

test('results are classified: partial, failed, 401, malformed', async (t) => {
  const h = await boot(t, { production: false });
  h.setReply({ status: 200, headers: {}, body: '{"data":{"thing":1,"other":null},"errors":[{"message":"other failed","path":["other"],"extensions":{"code":"X"}}]}' });
  assert.equal((await h.run('query', 'query Thing { thing }')).resultClass, 'partial');
  h.setReply({ status: 200, headers: {}, body: '{"data":null,"errors":[{"message":"bad"}]}' });
  assert.equal((await h.run('query', 'query Thing { thing }')).resultClass, 'failed');
  h.setReply({ status: 401, headers: {}, body: '{"errors":[{"message":"Unauthorized"}]}' });
  const unauthorized = await h.run('query', 'query Thing { thing }');
  assert.equal(unauthorized.resultClass, 'failed');
  assert.ok(unauthorized.resultReasons.includes('HTTP 401'));
  h.setReply({ status: 200, headers: {}, body: 'not json' });
  assert.equal((await h.run('query', 'query Thing { thing }')).resultClass, 'failed');
});

test('history keeps the document, masks sensitive variables, and records the operation type', async (t) => {
  const h = await boot(t, { production: false });
  const r = await h.run('query', 'mutation Thing { thing }');
  const entry = h.history(r.historyId);
  assert.equal(entry.operation.protocol, 'graphql');
  assert.equal(entry.operation.operationType, 'mutation');
  assert.equal(entry.operation.graphqlField, 'thing');
  const stored = JSON.parse(entry.request.body);
  assert.equal(stored.query, 'mutation Thing { thing }');
  assert.equal(stored.variables.password, '[REDACTED]');
  assert.equal(stored.variables.id, 7);
  assert.equal(JSON.stringify(entry).includes('hunter2'), false);
});

test('fetch all pages runs through the same pipeline: one confirmation, one history entry, merged result', async (t) => {
  const h = await boot(t, { production: true });
  const rows = Array.from({ length: 45 }, (_v, i) => ({ id: `r${i}` }));
  h.setReply((req) => {
    const page = JSON.parse(req.body).variables.page ?? 0;
    return { status: 200, headers: {}, body: JSON.stringify({ data: { thing: { content: rows.slice(page * 20, page * 20 + 20), totalPages: 3 } } }) };
  });
  const paginate = { kind: 'page', rootField: 'thing', pageArg: 'page', sizeArg: 'size', contentField: 'content', defaults: { page: 0, size: 20 } };
  // A query in production needs no typed confirmation, and the whole fetch is one run.
  const r = await h.run('query', 'query Thing { thing }', { paginate });
  assert.equal(r.status, 200);
  assert.equal(r.pagination.pages, 3);
  assert.equal(r.pagination.stoppedBecause, 'done');
  assert.equal(JSON.parse(r.body).data.thing.content.length, 45);
  assert.equal(h.sent.length, 3);
  assert.deepEqual(h.sent.map((s) => JSON.parse(s.body).variables.page ?? 0), [0, 1, 2]);
  assert.equal(h.history(r.historyId).response.body.includes('r44'), true);
});

test('a bad paging descriptor is ignored and the request is sent once', async (t) => {
  const h = await boot(t, { production: false });
  const r = await h.run('query', 'query Thing { thing }', { paginate: { kind: 'page', rootField: 'not valid!', pageArg: 'page', contentField: 'c' } });
  assert.equal(r.status, 200);
  assert.equal(h.sent.length, 1);
  assert.equal(r.pagination, undefined);
});

test('cancel aborts the in-flight request and reports it as cancelled', async (t) => {
  const h = await boot(t, { production: false });
  h.setReply((req) => new Promise((_resolve, reject) => {
    req.signal.addEventListener('abort', () => reject(Object.assign(new Error('The request was cancelled.'), { cancelled: true })));
  }));
  const pending = h.run('query', 'query Thing { thing }', { runId: 'run-1' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await h.cancel('run-1'), { ok: true });
  const r = await pending;
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  assert.match(r.problems[0], /cancelled/);
  assert.deepEqual(await h.cancel('run-1'), { ok: false }); // already finished
});
