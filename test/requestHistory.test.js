const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const requestHistory = require('../lib/requestHistory');
const aiRedaction = require('../lib/aiRedaction');

function sample(id = 'run:1') {
  return {
    id,
    workspaceId: 'workspace:1',
    operation: {
      operationId: 'orders:create', serviceId: 'orders', serviceName: 'Orders', contractVersion: 'v1',
      method: 'POST', path: '/orders', summary: 'Create order',
    },
    environmentName: 'Local',
    request: {
      method: 'POST',
      url: 'https://example.test/orders?token=secret-value',
      headers: { Authorization: 'Bearer secret-value', Accept: 'application/json' },
      body: '{"token":"secret-value"}',
    },
    response: { status: 201, headers: {}, body: '{"id":"123","token":"secret-value"}', durationMs: 20, problems: [] },
    outcome: 'success',
  };
}

test('sanitizes sensitive request values while preserving the displayed response', () => {
  const entry = requestHistory.sanitizeEntry({
    ...sample(),
    request: {
      ...sample().request,
      draft: {
        environmentId: 'local',
        useAccessToken: true,
        acceptIncomplete: false,
        values: { id: '123', token: 'secret-value' },
        document: 'Create with secret-value',
        headers: 'X-Api-Key: secret-value\nAccept: application/json',
        body: {
          mode: 'raw',
          mediaType: 'application/json',
          format: 'json',
          value: '{"password":"secret-value","name":"ordinary"}',
        },
      },
    },
  }, (value) => value.replaceAll('secret-value', '[REDACTED]'));
  assert.equal(entry.request.url.includes('secret-value'), false);
  assert.equal(entry.request.headers.Authorization, '[REDACTED]');
  assert.equal(entry.request.body.includes('secret-value'), false);
  assert.equal(entry.response.body, '{"id":"123","token":"secret-value"}');
  assert.equal(entry.request.draft.values.id, '123');
  assert.equal(entry.request.draft.values.token, '[REDACTED]');
  assert.match(entry.request.draft.headers, /X-Api-Key: \[REDACTED\]/);
  assert.equal(JSON.parse(entry.request.draft.body.value).password, '[REDACTED]');
  assert.equal(entry.request.draft.useAccessToken, true);
});

test('redacts full sensitive JSON values without breaking JSON or changing unrelated responses', () => {
  const body = '{\n  "password": "alpha beta", "token": 12345, "nested": {"clientSecret": "a\\\"b"}, "id": 17\n}';
  const safe = requestHistory.sanitizeBody(body, aiRedaction.redact);
  assert.deepEqual(JSON.parse(safe), {
    password: '[REDACTED]', token: '[REDACTED]', nested: { clientSecret: '[REDACTED]' }, id: 17,
  });
  const ordinary = '{ "items": [1, 2], "name": "order" }\n';
  assert.equal(requestHistory.sanitizeBody(ordinary, aiRedaction.redact), ordinary);
});

test('preserves complete response bodies larger than 1 MB', () => {
  const body = 'a'.repeat(1024 * 1024 + 128);
  const entry = requestHistory.sanitizeEntry({ ...sample(), response: { body } }, String);
  assert.equal(entry.response.body, body);
});

test('persists, filters, pins and removes history entries', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history-v1.json');
  const store = requestHistory.createStore(file);
  const first = store.add(sample('run:one'), String);
  store.add({ ...sample('run:two'), workspaceId: 'workspace:2' }, String);
  assert.equal(store.list({ workspaceId: 'workspace:1' }).length, 1);
  assert.equal(store.get(first.id).response.status, 201);
  assert.equal(store.setPinned(first.id, true).pinned, true);
  store.clear('workspace:1');
  assert.equal(store.get(first.id), null);
  assert.equal(store.list({ workspaceId: 'workspace:2' }).length, 1);
  store.clear();
  assert.equal(store.list().length, 0);
  fs.rmSync(directory, { recursive: true });
});

test('paginates and searches history without mixing an empty workspace with other workspaces', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const store = requestHistory.createStore(path.join(directory, 'history.json'));
  for (let i = 0; i < 12; i += 1) {
    store.add({ ...sample(`run:${i}`), workspaceId: i === 0 ? '' : 'workspace:1' }, String);
  }
  const first = store.listPage({ workspaceId: 'workspace:1', query: 'orders', limit: 5, offset: 0 });
  const second = store.listPage({ workspaceId: 'workspace:1', query: 'orders', limit: 5, offset: 5 });
  assert.equal(first.total, 11);
  assert.equal(first.entries.length, 5);
  assert.equal(second.entries.length, 5);
  assert.equal(new Set([...first.entries, ...second.entries].map((entry) => entry.id)).size, 10);
  assert.equal(store.listPage({ workspaceId: '' }).total, 1);
  fs.rmSync(directory, { recursive: true });
});

test('recent APIs deduplicate executions by canonical workspace identity and hide dismissed keys', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-recent-'));
  const store = requestHistory.createStore(path.join(directory, 'history.json'));
  store.add(sample('first'), String);
  store.add({ ...sample('second'), operation: { ...sample().operation, summary: 'Latest' } }, String);
  store.add({ ...sample('other'), workspaceId: 'workspace:2' }, String);
  const recent = store.listRecent();
  assert.equal(recent.length, 2);
  assert.equal(recent[0].workspaceId, 'workspace:2');
  const hidden = new Set([recent[0].key]);
  assert.equal(store.listRecent({ hiddenKeys: hidden }).length, 1);
});

test('retention keeps pinned entries and the most recent regular entries', () => {
  const now = Date.now();
  const entries = [
    { id: 'old', createdAt: new Date(now - 60 * 86400000).toISOString(), pinned: false },
    { id: 'pinned', createdAt: new Date(now - 60 * 86400000).toISOString(), pinned: true },
    { id: 'recent-one', createdAt: new Date(now - 1000).toISOString(), pinned: false },
    { id: 'recent-two', createdAt: new Date(now - 500).toISOString(), pinned: false },
  ];
  const kept = requestHistory.retain(entries, { retentionDays: 30, maxEntries: 10 }, now);
  assert.deepEqual(kept.map((entry) => entry.id), ['pinned', 'recent-one', 'recent-two']);
});

test('pins are preserved when the limit is reached or exceeded', () => {
  const now = Date.now();
  const entries = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), createdAt: new Date(now + i).toISOString(), pinned: i < 11,
  }));
  assert.deepEqual(requestHistory.retain(entries, { retentionDays: 30, maxEntries: 10 }, now).map((entry) => entry.id),
    entries.map((entry) => entry.id));
});

test('redacts sensitive request values without changing displayed response XML and headers', () => {
  const entry = requestHistory.sanitizeEntry({
    ...sample(),
    request: {
      ...sample().request,
      url: 'https://user:pass@example.test/?api_key=alpha%20beta&order=123',
      headers: { 'X-Client-Secret': 'alpha beta' },
    },
    response: {
      headers: { Authorization: 'Bearer visible-response-value' },
      body: '<response clientSecret="alpha beta"><password>alpha beta</password><id>123</id></response>',
    },
  }, aiRedaction.redact);
  assert.equal(entry.request.url.includes('alpha'), false);
  assert.equal(entry.request.url.includes('user:pass'), false);
  assert.equal(entry.request.headers['X-Client-Secret'], '[REDACTED]');
  assert.equal(entry.response.headers.Authorization, 'Bearer visible-response-value');
  assert.equal(entry.response.body, '<response clientSecret="alpha beta"><password>alpha beta</password><id>123</id></response>');
});

test('resanitizes legacy requests while preserving response identity and isolating empty-workspace clearing', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history.json');
  const legacy = requestHistory.sanitizeEntry(sample(), String);
  legacy.response.body = '{"password":"old private value","id":"123"}';
  legacy.pinned = true;
  fs.writeFileSync(file, JSON.stringify([legacy]));
  const store = requestHistory.createStore(file, undefined, aiRedaction.redact);
  assert.equal(JSON.parse(store.get(legacy.id).response.body).password, 'old private value');
  assert.equal(store.get(legacy.id).createdAt, legacy.createdAt);
  assert.equal(store.get(legacy.id).pinned, true);
  assert.equal(fs.readFileSync(file, 'utf8').includes('old private value'), true);
  store.add({ ...sample('empty'), workspaceId: '' }, String);
  store.clear('');
  assert.equal(store.get('empty'), null);
  assert.ok(store.get(legacy.id));
  fs.rmSync(directory, { recursive: true });
});

test('session-only history is removed from disk', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history-v1.json');
  const persistent = requestHistory.createStore(file);
  persistent.add(sample(), String);
  assert.equal(fs.existsSync(file), true);
  persistent.setOptions({ mode: 'session', retentionDays: 30, maxEntries: 100 });
  assert.equal(fs.existsSync(file), false);
  assert.equal(persistent.list().length, 1);
  fs.rmSync(directory, { recursive: true });
});

test('session-only startup removes any leftover local history', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history.json');
  requestHistory.createStore(file).add(sample(), String);
  const store = requestHistory.createStore(file, { mode: 'session' });
  assert.equal(fs.existsSync(file), false);
  assert.equal(store.list().length, 1);
  fs.rmSync(directory, { recursive: true });
});

test('does not report a failed history write as an in-memory success', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history.json');
  const store = requestHistory.createStore(file);
  store.add(sample('first'), String);
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw new Error('disk write failed'); };
    assert.throws(() => store.add(sample('second'), String), /disk write failed/);
    assert.throws(() => store.setPinned('first', true), /disk write failed/);
    assert.equal(store.get('second'), null);
    assert.equal(store.get('first').pinned, false);
  } finally {
    fs.renameSync = rename;
    fs.rmSync(directory, { recursive: true });
  }
});

test('rejects malformed saved history instead of discarding it', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-'));
  const file = path.join(directory, 'history.json');
  fs.writeFileSync(file, '{invalid');
  assert.throws(() => requestHistory.createStore(file), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{invalid');
  fs.rmSync(directory, { recursive: true });
});

// Every GraphQL operation of a service is "POST /graphql", so Recent APIs must tell them apart by type and field.
function graphqlSample(id, field, type = 'query', body = `{"query":"{ ${field} }"}`) {
  return {
    ...sample(id),
    operation: {
      operationId: `svc.${type}.${field}`, serviceId: 'svc', serviceName: 'Orders', contractVersion: '',
      method: 'POST', path: '/graphql', summary: field, protocol: 'graphql', operationType: type, graphqlField: field,
    },
    request: { method: 'POST', url: 'https://example.test/graphql', headers: {}, body },
    response: { status: 200, headers: {}, body: `{"data":{"${field}":1}}`, durationMs: 5, problems: [] },
  };
}

test('recent APIs keep one row per GraphQL field, newest first, each pointing at its own latest run', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-recent-gql-'));
  const store = requestHistory.createStore(path.join(directory, 'history.json'));
  store.add(graphqlSample('run:a1', 'orders'), String);
  store.add(graphqlSample('run:b1', 'customers'), String);
  store.add(graphqlSample('run:a2', 'orders'), String);
  store.add(graphqlSample('run:c1', 'addOrder', 'mutation'), String);
  const recent = store.listRecent();
  assert.deepEqual(recent.map((row) => row.operation.graphqlField), ['addOrder', 'orders', 'customers']);
  assert.equal(new Set(recent.map((row) => row.key)).size, 3);
  assert.equal(store.get(recent[1].historyId).response.body, '{"data":{"orders":1}}');
  assert.equal(store.get(recent[2].historyId).response.body, '{"data":{"customers":1}}');
  // Removing one GraphQL API from Recent leaves the others.
  assert.equal(store.listRecent({ hiddenKeys: new Set([recent[1].key]) }).length, 2);
  fs.rmSync(directory, { recursive: true });
});

test('the recent key is the workspace plus the api id, and the app and the store compute the same key', () => {
  const identity = require('../lib/operationIdentity');
  const { apiIdOf } = require('../lib/apiId');
  const rest = sample();
  assert.equal(identity.recentKeyOf(rest.workspaceId, rest.operation), JSON.stringify(['workspace:1', apiIdOf(rest.operation)]));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-recent-key-'));
  const store = requestHistory.createStore(path.join(directory, 'history.json'));
  const entry = store.add(graphqlSample('run:k1', 'orders'), String);
  assert.equal(store.listRecent()[0].key, identity.recentKeyOf(entry.workspaceId, entry.operation));
  fs.rmSync(directory, { recursive: true });
});
