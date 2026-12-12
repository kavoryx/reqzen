'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createSampleManager, SAMPLE_NAME, snapshotText } = require('../../lib/sample/manager');

function fakeWorkspace() {
  const state = { items: [], active: '', activated: [], removed: [], nextId: 1 };
  const deps = {
    readSnapshots: () => state.items.map((i) => ({ ...i })),
    saveSnapshots: (items) => { state.items = items.map((i) => ({ ...i })); },
    openText: (name, text) => { const item = { id: `snap-${state.nextId++}`, name, text }; state.items.push(item); state.active = item.id; return { id: item.id, name, text }; },
    activate: (id) => { const item = state.items.find((i) => i.id === id); if (!item) return null; state.active = id; state.activated.push(id); return { id, name: item.name, text: item.text }; },
    activeId: () => state.active,
    removeSnapshot: (id) => { state.items = state.items.filter((i) => i.id !== id); state.removed.push(id); },
  };
  return { state, deps };
}
const get = (url) => new Promise((resolve, reject) => { http.get(url, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); }).on('error', reject); });

test('start opens the sample with two environments on the same loopback server', async () => {
  const { state, deps } = fakeWorkspace();
  const manager = createSampleManager(deps);
  const result = await manager.start();
  try {
    assert.equal(result.ok, true);
    assert.equal(result.running, true);
    assert.equal(result.snapshot.name, SAMPLE_NAME);
    const snapshot = JSON.parse(result.snapshot.text);
    assert.deepEqual(snapshot.environments.map((e) => e.environmentId), ['sample-local', 'sample-staging']);
    for (const env of snapshot.environments) { assert.match(env.baseUrl, /^http:\/\/127\.0\.0\.1:\d+(\/staging)?$/); assert.equal(env.production, false); assert.equal(env.trustPlainHttp, true); }
    assert.equal(snapshot.operations.length, 15);
    assert.equal(state.items.length, 1);
    const health = await get(`${result.url}/health`);
    assert.equal(health.status, 200);
  } finally { await manager.stop(); }
});

test('starting again re-points the same snapshot instead of adding another one', async () => {
  const { state, deps } = fakeWorkspace();
  const manager = createSampleManager(deps);
  try {
    const first = await manager.start();
    const second = await manager.start();
    assert.equal(state.items.length, 1);
    assert.equal(second.snapshot.id, first.snapshot.id);
    assert.equal(manager.status().present, true);
  } finally { await manager.stop(); }
});

test('after a restart the stored sample is pointed at a new server and re-activated when it is the open snapshot', async () => {
  const { state, deps } = fakeWorkspace();
  const old = createSampleManager(deps);
  const first = await old.start();
  const oldPort = new URL(first.url).port;
  await old.stop();
  const fresh = createSampleManager(deps);
  try {
    assert.equal(fresh.status().running, false);
    assert.equal(fresh.status().present, true);
    const restored = await fresh.restore();
    assert.equal(restored.running, true);
    const text = state.items[0].text;
    assert.ok(text.includes(new URL(restored.url).port));
    assert.equal(state.items[0].id, first.snapshot.id);
    assert.ok(state.activated.includes(first.snapshot.id));
    assert.ok(oldPort);
  } finally { await fresh.stop(); }
});

test('restore starts nothing when there is no sample in the workspace', async () => {
  const { deps } = fakeWorkspace();
  let started = 0;
  const manager = createSampleManager({ ...deps, start: async () => { started += 1; throw new Error('must not start'); } });
  const status = await manager.restore();
  assert.equal(started, 0);
  assert.equal(status.running, false);
  assert.equal(status.present, false);
});

test('restore leaves other snapshots and the active snapshot alone', async () => {
  const { state, deps } = fakeWorkspace();
  const first = createSampleManager(deps);
  await first.start();
  await first.stop();
  state.items.push({ id: 'mine', name: 'my-project.json', text: '{}' });
  state.active = 'mine';
  const before = state.items[1].text;
  const manager = createSampleManager(deps);
  try { await manager.restore(); assert.equal(state.active, 'mine'); assert.equal(state.items[1].text, before); assert.equal(state.activated.length, 0); } finally { await manager.stop(); }
});

test('remove stops the server and takes the sample out of the workspace, leaving other snapshots', async () => {
  const { state, deps } = fakeWorkspace();
  const manager = createSampleManager(deps);
  state.items.push({ id: 'mine', name: 'my-project.json', text: '{}' });
  const started = await manager.start();
  const removed = await manager.remove();
  assert.equal(removed.running, false);
  assert.equal(removed.present, false);
  assert.deepEqual(state.items.map((i) => i.id), ['mine']);
  await assert.rejects(() => get(`${started.url}/health`));
});

test('a server that fails to start is reported and leaves the workspace unchanged', async () => {
  const { state, deps } = fakeWorkspace();
  const manager = createSampleManager({ ...deps, start: async () => { throw new Error('port busy'); } });
  await assert.rejects(() => manager.start(), /port busy/);
  assert.equal(state.items.length, 0);
  assert.equal(manager.status().running, false);
});

test('two starts at once share one server', async () => {
  const { deps } = fakeWorkspace();
  let launches = 0;
  const real = require('../../lib/sample/server').start;
  const manager = createSampleManager({ ...deps, start: () => { launches += 1; return real(); } });
  try { await Promise.all([manager.start(), manager.start()]); assert.equal(launches, 1); } finally { await manager.stop(); }
});

test('the environments in the text never point anywhere but loopback', () => {
  const snapshot = JSON.parse(snapshotText('http://127.0.0.1:4321'));
  for (const env of snapshot.environments) assert.ok(new URL(env.baseUrl).hostname === '127.0.0.1');
});
