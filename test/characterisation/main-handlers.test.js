// Runs the real main process (main.js, with a stubbed `electron` module) and calls its IPC handlers. The recorded
// results must stay identical while main.js is split into modules. Volatile values (ids, times, ports, folders) are masked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { loadMain } = require('../helpers/loadMain');
const { expectSnapshot } = require('../helpers/snapshot');

function mask(value, ctx) {
  let text = JSON.stringify(value === undefined ? null : value);
  text = text.split(ctx.userData).join('<data>').split(ctx.userData.replace(/\\/g, '\\\\')).join('<data>');
  text = text.replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>');
  text = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>');
  text = text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<time>');
  text = text.replace(/"durationMs":\d+/g, '"durationMs":"<n>"').replace(/"date":"[^"]*"/g, '"date":"<date>"').replace(/"day":"\d{4}-\d{2}-\d{2}"/g, '"day":"<day>"');
  text = text.replace(/"connection":"[^"]*"/g, '"connection":"<c>"').replace(/"keep-alive":"[^"]*"/g, '"keep-alive":"<k>"');
  return JSON.parse(text);
}

async function attempt(app, channel, payload) {
  try { return { value: await app.call(channel, payload) }; } catch (error) { return { threw: error instanceof Error ? error.message : String(error) }; }
}

test('main process: every channel is registered and the default (fresh profile) reads are unchanged', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-main-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const app = await loadMain({ userData });
  const expected = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '__snapshots__', 'characterisation', 'ipc-handlers.json'), 'utf8'));
  assert.deepEqual(app.channels(), expected);
  const reads = ['preferences:get', 'env:list', 'env:orderGet', 'variables:list', 'payloads:list', 'library:get', 'confirmations:list',
    'history:list', 'history:recent', 'responseMappings:list', 'scanRules:get', 'tokenTypes:list', 'customRequests:list',
    'snapshot:list', 'snapshot:last', 'github:listClones', 'docs:get', 'docs:job'];
  const results = {};
  for (const channel of reads) results[channel] = mask(await attempt(app, channel, channel === 'history:list' ? { limit: 10 } : undefined), { userData });
  expectSnapshot('characterisation/main-fresh-reads', results);
});

test('main process: saving and reading settings, environments, variables, requests and payloads is unchanged', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-main-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const app = await loadMain({ userData });
  const out = {};
  out.envSave = mask(await attempt(app, 'env:save', { name: 'Lab', baseUrl: 'http://lab.example.test:8080', production: false }), { userData });
  out.envSaveBad = mask(await attempt(app, 'env:save', { name: '', baseUrl: 'ftp://nope' }), { userData });
  const list = await app.call('env:list');
  const id = list.yours[0].id;
  out.envEdit = mask(await attempt(app, 'env:save', { id, name: 'Lab', baseUrl: 'https://lab.example.test', production: true, trustPlainHttp: true }), { userData });
  out.envList = mask(await attempt(app, 'env:list'), { userData });
  out.envOrder = mask(await attempt(app, 'env:orderSave', { ids: [id] }), { userData });
  out.confirmationsSave = mask(await attempt(app, 'confirmations:save', { environmentId: id, methods: { GET: true } }), { userData });
  out.confirmationsRequired = mask(await attempt(app, 'confirmations:required', { environmentName: 'Lab', method: 'POST' }), { userData });
  out.variableSave = mask(await attempt(app, 'variables:save', { name: 'itemId', value: 'item-1', byEnvironment: { [id]: 'item-2' } }), { userData });
  out.variableBad = mask(await attempt(app, 'variables:save', { name: '1 bad', value: '' }), { userData });
  out.payloadSave = mask(await attempt(app, 'payloads:save', { operationId: 'op-1', text: '{"name":"x"}' }), { userData });
  out.payloadBad = mask(await attempt(app, 'payloads:save', { operationId: 'op-1', text: '{broken' }), { userData });
  out.customSave = mask(await attempt(app, 'customRequests:save', { request: { name: 'Health', method: 'GET', url: '/health' } }), { userData });
  out.customBad = mask(await attempt(app, 'customRequests:save', { request: { name: '', method: 'TRACE', url: '' } }), { userData });
  out.prefSave = mask(await attempt(app, 'preferences:save', { preferences: { mode: 'dark', palette: 'teal', textScale: 110 } }), { userData });
  out.libraryGet = mask(await attempt(app, 'library:get'), { userData });
  out.envDelete = mask(await attempt(app, 'env:delete', id), { userData });
  out.envAfter = mask(await attempt(app, 'env:list'), { userData });
  expectSnapshot('characterisation/main-save-flows', out);
});

test('main process: a request is checked, sent, answered and recorded in history', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-main-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ path: req.url, method: req.method })); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = await loadMain({ userData });
  await app.call('env:save', { name: 'Local', baseUrl: base });
  const environmentId = (await app.call('env:list')).yours[0].id;
  const operation = { operationId: 'op-1', serviceName: 'shop-service', httpMethod: 'GET', pathTemplate: '/items', summary: 'List items', schemaComplete: true };
  const run = (over = {}) => ({ method: 'GET', url: `${base}/items?page=0`, headers: {}, body: null, environmentId, environmentName: 'Local', token: 'fake-token-value', confirmInsecure: true, operation, ...over });
  const out = {};
  out.ok = mask(await attempt(app, 'request:run', run()), { userData });
  out.needsInsecureConfirm = mask(await attempt(app, 'request:run', run({ confirmInsecure: false })), { userData });
  out.wrongOrigin = mask(await attempt(app, 'request:run', run({ url: 'http://127.0.0.1:1/items' })), { userData });
  out.noToken = mask(await attempt(app, 'request:run', run({ token: '' })), { userData });
  out.history = mask(await attempt(app, 'history:list', { limit: 10 }), { userData });
  const first = (await app.call('history:list', { limit: 10 })).entries[0];
  out.pin = mask(await attempt(app, 'history:pin', { id: first && first.id, pinned: true }), { userData });
  out.recent = mask(await attempt(app, 'history:recent', { limit: 5 }), { userData });
  expectSnapshot('characterisation/main-request-flow', out);
});
