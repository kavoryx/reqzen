'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createPackStore } = require('../../lib/rulePacks/install');
const { runScan } = require('../../lib/scanRunner');
const localScan = require('../../lib/localScan');
const sig = require('../../lib/rulePacks/signature');
const { micronaut, signed, tmp, walk } = require('./helpers');

const open = (t, extra = {}) => { const dir = tmp(t); return { dir, store: createPackStore({ dir, scan: runScan, ...extra }) }; };
const text = (p) => JSON.stringify(p);
const OK = { confirmed: true, acceptUnverified: true };

test('looking at a pack installs nothing, and says what the user needs to decide', (t) => {
  const { dir, store } = open(t);
  const info = store.inspect(text(micronaut()));
  assert.equal(info.ok, true);
  assert.equal(info.manifest.name, 'Micronaut (Java)');
  assert.equal(info.provenance.status, 'unsigned');
  assert.equal(info.needsAccept, true);
  assert.equal(info.tests, 2);
  assert.deepEqual(info.ruleSets, [{ index: 0, name: 'Micronaut (Java)', kind: 'http' }]);
  assert.match(info.hash, /^[0-9a-f]{64}$/);
  assert.equal(fs.existsSync(dir) ? walk(dir).length : 0, 0);
  assert.equal(store.inspect('{nope').ok, false);
  const broken = store.inspect(text({ manifest: { id: 'x' }, rules: [] }));
  assert.equal(broken.ok, false);
  assert.equal(broken.manifest, null, 'a pack that fails validation shows no half-filled manifest');
  assert.equal(broken.installed, null);
});

test('installing needs confirmation, and an unsigned or untrusted pack needs a second, explicit accept', (t) => {
  const { store } = open(t);
  assert.match(store.install(text(micronaut()), {}).problems[0], /Confirm/);
  assert.match(store.install(text(micronaut()), { confirmed: true }).problems[0], /unsigned/);
  const { pack } = signed();
  assert.match(store.install(text(pack), { confirmed: true }).problems[0], /not trusted/);
  assert.deepEqual(store.list(), []);
  assert.equal(store.install(text(pack), OK).ok, true);
  assert.equal(store.list()[0].acceptedUnverified, true);
});

test('a tampered pack is refused even when the user accepts everything', (t) => {
  const { store } = open(t);
  const { pack } = signed();
  pack.rules[0].classMarkers.push('Injected');
  const r = store.install(text(pack), OK);
  assert.equal(r.ok, false);
  assert.match(r.problems.join(' '), /signature does not match/);
  assert.equal(store.inspect(text(pack)).manifest.name, 'Micronaut (Java)', 'a well-formed pack that fails its signature still shows what it is');
  assert.deepEqual(store.list(), []);
});

test('a pack signed by a key the user trusts installs without the extra accept; untrusting brings it back', (t) => {
  const { store } = open(t);
  const { pack } = signed();
  const { fingerprint } = sig.verify(pack);
  assert.equal(store.trust(fingerprint, 'Example Author').ok, true);
  assert.equal(store.inspect(text(pack)).needsAccept, false);
  assert.equal(store.install(text(pack), { confirmed: true }).ok, true);
  assert.equal(store.list()[0].provenance.status, 'verified');
  store.untrust(fingerprint);
  assert.equal(store.list()[0].provenance.status, 'signed-untrusted');
  assert.equal(store.trust('nope').ok, false);
});

test('installing again replaces the pack, and the review says it is an upgrade', (t) => {
  const { store } = open(t);
  assert.equal(store.install(text(micronaut()), OK).upgraded, false);
  const next = micronaut(); next.manifest.version = '1.1.0';
  assert.deepEqual(store.inspect(text(next)).installed, { version: '1.0.0' });
  assert.equal(store.install(text(next), OK).upgraded, true);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].version, '1.1.0');
});

test('uninstalling removes the pack, its backups and its presets; nothing of its rules stays on disk', (t) => {
  const { dir, store } = open(t);
  const next = micronaut(); next.manifest.version = '1.0.1';
  store.install(text(micronaut()), OK); store.install(text(next), OK);
  assert.equal(store.presets().http.length, 1);
  assert.equal(store.uninstall('micronaut-java'), true);
  assert.equal(store.uninstall('micronaut-java'), false);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.presets(), { http: [], graphql: [] });
  for (const file of walk(dir)) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /QueryValue|OrdersController/, file);
  assert.equal(walk(path.join(dir, 'packs')).length, 0);
});

test('a pack file changed on disk after install is no longer offered or used', async (t) => {
  const { dir, store } = open(t);
  store.install(text(micronaut()), OK);
  const file = path.join(dir, 'packs', 'micronaut-java.json');
  const edited = JSON.parse(fs.readFileSync(file, 'utf8')); edited.rules[0].classMarkers.push('Sneaky');
  fs.writeFileSync(file, JSON.stringify(edited));
  const [entry] = store.list();
  assert.equal(entry.usable, false);
  assert.match(entry.problem, /changed after it was installed/);
  assert.equal(entry.provenance.status, 'tampered');
  assert.deepEqual(store.presets().http, []);
  fs.rmSync(file);
  assert.match(store.list()[0].problem, /missing/);
  assert.equal((await store.runTests('micronaut-java')).ok, false, 'its tests cannot run either');
});

test('the pack\'s own tests run against the real scanner and pass; a wrong expectation fails with what was missing and unexpected', async (t) => {
  const { store } = open(t);
  store.install(text(micronaut()), OK);
  const good = await store.runTests('micronaut-java');
  assert.equal(good.ok, true);
  assert.deepEqual([good.passed, good.failed], [2, 0]);
  assert.equal(good.results[0].found, 3);
  const bad = micronaut(); bad.manifest.id = 'micronaut-wrong';
  bad.tests[0].expectedOperations = [{ method: 'GET', path: '/orders' }, { method: 'PUT', path: '/orders/{orderId}' }];
  store.install(text(bad), OK);
  const failed = await store.runTests('micronaut-wrong');
  assert.equal(failed.failed, 1);
  assert.deepEqual(failed.results[0].missing, ['PUT /orders/{orderId}']);
  assert.deepEqual(failed.results[0].extra.sort(), ['GET /orders/{orderId}', 'POST /orders/{orderId}/cancel']);
  assert.equal((await store.runTests('nope')).ok, false);
});

test('"test on a folder" reports what the pack finds and writes nothing into the folder', async (t) => {
  const { store } = open(t);
  store.install(text(micronaut()), OK);
  const folder = tmp(t, 'reqzen-src-');
  const file = path.join(folder, 'src', 'Cart.java');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '@Controller("/cart")\npublic class Cart {\n  @Get("/{cartId}")\n  public Cart get(@PathVariable String cartId) { return null; }\n  @Put("/{cartId}")\n  public void put(@PathVariable String cartId, @Body Cart cart) { }\n}\n');
  const before = walk(folder);
  const report = await store.testOnFolder('micronaut-java', folder);
  assert.equal(report.ok, true);
  assert.equal(report.operationCount, 2);
  assert.deepEqual(report.byMethod, { GET: 1, PUT: 1 });
  assert.deepEqual(report.sample.map((s) => `${s.method} ${s.path}`).sort(), ['GET /cart/{cartId}', 'PUT /cart/{cartId}']);
  assert.deepEqual(walk(folder), before);
  assert.equal((await store.testOnFolder('micronaut-java', folder, 5)).ok, false);
});

test('acceptance: a third-party pack installs, passes its own fixtures, and its rules scan a project into catalog entries', async (t) => {
  const { store } = open(t);
  assert.equal(store.install(text(micronaut()), OK).ok, true);
  assert.equal((await store.runTests('micronaut-java')).failed, 0);
  const preset = store.presets().http[0];
  assert.equal(preset.id, 'pack:micronaut-java:0');
  const folder = tmp(t, 'reqzen-proj-');
  const pack = micronaut();
  for (const [file, content] of Object.entries(pack.fixtures.orders.files)) { const target = path.join(folder, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content); }
  const built = localScan.buildFromFolders([{ folder, service: 'orders', label: 'orders' }], { rules: preset.rules });
  const ops = JSON.parse(built.text).operations;
  assert.deepEqual(ops.map((o) => `${o.httpMethod} ${o.pathTemplate}`).sort(), ['GET /orders', 'GET /orders/{orderId}', 'POST /orders/{orderId}/cancel']);
  assert.ok(ops.every((o) => o.operationId && o.serviceName === 'orders'));
});

test('a store keeps at most 50 packs', (t) => {
  const { store } = open(t);
  for (let i = 0; i < 50; i++) { const p = micronaut(); p.manifest.id = `pack-${String(i).padStart(2, '0')}`; assert.equal(store.install(text(p), OK).ok, true); }
  const extra = micronaut(); extra.manifest.id = 'one-too-many';
  assert.match(store.install(text(extra), OK).problems[0], /at most 50/);
  const again = micronaut(); again.manifest.id = 'pack-00'; again.manifest.version = '2.0.0';
  assert.equal(store.install(text(again), OK).ok, true, 'replacing one is still fine');
});
