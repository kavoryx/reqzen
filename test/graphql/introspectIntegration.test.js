// Fetch schema (graphql:introspect) through the real IPC pipeline with a stubbed network layer.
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
  const introspect = (extra = {}, input = {}) => handlers['graphql:introspect'](event, {
    run: { operation: operations[0], method: 'POST', url: 'https://env.example/graphql', headers: {}, body: null, environmentId: 'env', environmentName: 'Env', noAuth: true, ...extra },
    serviceKey: 'ws|s1|env', ...input,
  });
  const historyList = () => handlers['history:list'](event, { limit: 50 });
  const run = (type, query, extra = {}) => handlers['request:run'](event, {
    operation: operations.find((o) => o.operationType === type), method: 'POST', url: 'https://env.example/graphql', headers: {},
    body: { mode: 'graphql', query, variables: '{"password":"hunter2","id":7}', operationName: 'Thing' },
    environmentId: 'env', environmentName: 'Env', noAuth: true, ...extra,
  });
  const cancel = (runId) => handlers['request:cancel'](event, { runId });
  return { run, cancel, introspect, historyList, sent, setReply: (r) => { reply = r; }, history: (id) => handlers['history:get'](event, id).entry };
}

const { scanGraphqlFiles } = require('../../lib/graphql/scan');
const scanRules = require('../../lib/scanRules');
const { makeIntrospection } = require('../helpers/introspectionFixture');
const { readProject } = require('../helpers/graphqlProject');

function scanned() {
  const files = readProject(path.join(__dirname, '../fixtures/graphql-sample'));
  const out = scanGraphqlFiles({ files, rules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value, serviceName: 'shop-service', serviceId: 'svc', endpointFallback: '/api/graphql' });
  return { schema: out.schema, operations: out.operations.map((op) => ({ operationType: op.operationType, graphql: op.graphql })) };
}
const reply = (json) => ({ status: 200, headers: {}, body: JSON.stringify(json) });

test('fetch schema sends the standard introspection query, needs no confirmation as a read, and is not added to history', async (t) => {
  const h = await boot(t, { production: true });
  const s = scanned();
  h.setReply(reply(makeIntrospection(s.schema, s.operations)));
  const r = await h.introspect({}, { scanned: s.schema, operations: s.operations });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(h.sent.length, 1);
  const payload = JSON.parse(h.sent[0].body);
  assert.match(payload.query, /query IntrospectionQuery/);
  assert.equal(payload.operationName, 'IntrospectionQuery');
  assert.equal(h.sent[0].method, 'POST');
  assert.equal(r.drift.scanned.findings.length, 0);
  assert.equal(r.drift.previous, null);
  assert.ok(r.counts.types > 3 && r.counts.queries >= 5);
  const listed = h.historyList();
  assert.ok(Array.isArray(listed.entries), `unexpected history shape: ${Object.keys(listed)}`);
  assert.equal(listed.entries.length, 0);
  // A normal request does create an entry, so the zero above means something.
  h.setReply({ status: 200, headers: {}, body: '{"data":{"thing":1}}' });
  await h.run('query', 'query Thing { thing }');
  assert.equal(h.historyList().entries.length, 1);
});

test('the second fetch reports what changed since the first', async (t) => {
  const h = await boot(t, { production: false });
  const s = scanned();
  h.setReply(reply(makeIntrospection(s.schema, s.operations)));
  const first = await h.introspect({}, { scanned: s.schema, operations: s.operations });
  assert.equal(first.drift.previous, null);
  h.setReply(reply(makeIntrospection(s.schema, s.operations, (types) => {
    types.Query.fields = types.Query.fields.filter((f) => f.name !== 'order');
  })));
  const second = await h.introspect({}, { scanned: s.schema, operations: s.operations });
  assert.ok(second.previousFetchedAt);
  assert.ok(second.drift.previous.findings.some((f) => f.kind === 'field-removed' && f.path === 'Query.order'));
  assert.ok(second.drift.scanned.findings.some((f) => f.kind === 'field-removed' && f.path === 'Query.order' && f.severity === 'breaking'));
});

test('disabled introspection is explained and nothing is retried', async (t) => {
  const h = await boot(t, { production: false });
  h.setReply(reply({ errors: [{ message: 'GraphQL introspection is not allowed by Apollo Server, but the query contained __schema' }] }));
  const r = await h.introspect();
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /Introspection is disabled here; use scanned source or import SDL/);
  assert.equal(h.sent.length, 1);
});

test('a 401 is reported with the status, and a non-GraphQL operation is refused', async (t) => {
  const h = await boot(t, { production: false });
  h.setReply({ status: 401, headers: {}, body: '{"errors":[{"message":"Unauthorized"}]}' });
  const r = await h.introspect();
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /HTTP 401/);
  const rest = await h.introspect({ operation: { operationId: 'x', httpMethod: 'GET', pathTemplate: '/x' } });
  assert.equal(rest.ok, false);
  assert.match(rest.problems[0], /needs a GraphQL operation/);
});

test('the page cannot choose the body: a mutation operation still sends the introspection read', async (t) => {
  const h = await boot(t, { production: true });
  const s = scanned();
  h.setReply(reply(makeIntrospection(s.schema, s.operations)));
  const mutationOp = { operationId: 'shop.mutation.thing', serviceId: 's1', serviceName: 'Shop', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'mutation', graphql: { field: 'thing' } };
  const r = await h.introspect({ operation: mutationOp, body: { mode: 'graphql', query: 'mutation Wipe { wipe }', variables: '{}' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(JSON.parse(h.sent[0].body).query, /IntrospectionQuery/);
});
