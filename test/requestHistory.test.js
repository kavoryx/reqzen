const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const requestHistory = require('../lib/requestHistory');

function sample(id = 'run:1') {
  return {
    id,
    workspaceId: 'workspace:1',
    operation: { operationId: 'orders:create', method: 'POST', path: '/orders', summary: 'Create order' },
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

test('sanitizes sensitive request and response values', () => {
  const entry = requestHistory.sanitizeEntry(sample(), (value) => value.replaceAll('secret-value', '[REDACTED]'));
  assert.equal(entry.request.url.includes('secret-value'), false);
  assert.equal(entry.request.headers.Authorization, '[REDACTED]');
  assert.equal(entry.request.body.includes('secret-value'), false);
  assert.equal(entry.response.body.includes('secret-value'), false);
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
