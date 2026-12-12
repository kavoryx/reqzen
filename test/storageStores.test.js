const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../lib/storage');
const stores = require('../lib/storage/stores');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-stores-'));
  const ctx = { preferencesFile: path.join(dir, 'preferences.json'), libraryFile: path.join(dir, 'library.json') };
  return { dir, ctx, map: stores.storeMap(ctx) };
}

test('only allow-listed store names with a known file are listed', () => {
  const { map } = setup();
  assert.deepEqual(stores.listStores(map).map((s) => s.name).sort(), ['library', 'preferences']);
});

test('lists backups per store without exposing file paths', () => {
  const { ctx, map } = setup();
  storage.writeJson(ctx.preferencesFile, { a: 1 });
  storage.writeJson(ctx.preferencesFile, { a: 2 });
  const [prefs] = stores.listStores(map).filter((s) => s.name === 'preferences');
  assert.equal(prefs.exists, true);
  assert.ok(prefs.backups.length >= 1);
  assert.ok(!JSON.stringify(prefs).includes(path.sep + 'preferences.json'));
  assert.deepEqual(Object.keys(prefs.backups[0]).sort(), ['id', 'kind', 'modified', 'size']);
});

test('restore brings back an older version and keeps the current one as a snapshot', () => {
  const { ctx, map } = setup();
  storage.writeJson(ctx.preferencesFile, { version: 1 });
  storage.writeJson(ctx.preferencesFile, { version: 2 });
  const before = stores.listStores(map).find((s) => s.name === 'preferences');
  const previous = before.backups.find((b) => b.id === 'previous');
  assert.ok(previous);
  stores.restoreStore(map, 'preferences', previous.id);
  assert.deepEqual(JSON.parse(fs.readFileSync(ctx.preferencesFile, 'utf8')), { version: 1 });
  assert.ok(stores.listStores(map).find((s) => s.name === 'preferences').backups.some((b) => b.id.startsWith('before-restore')));
  assert.ok(stores.recentEvents().some((e) => e.type === 'restored' && e.file === 'preferences.json'));
});

test('reset removes the file after keeping a snapshot', () => {
  const { ctx, map } = setup();
  storage.writeJson(ctx.libraryFile, { favourites: [1] });
  stores.resetStore(map, 'library');
  assert.equal(fs.existsSync(ctx.libraryFile), false);
  assert.ok(stores.listStores(map).find((s) => s.name === 'library').backups.some((b) => b.id.startsWith('before-reset')));
});

test('unknown names, path-like names and prototype keys are refused', () => {
  const { map } = setup();
  for (const name of ['../etc/passwd', '/tmp/x', 'secrets', '__proto__', 'constructor', '', undefined, 5]) {
    assert.throws(() => stores.resetStore(map, name), /not available/);
    assert.throws(() => stores.restoreStore(map, name, 'previous'), /not available/);
  }
});

test('restoring an unknown backup id fails clearly', () => {
  const { ctx, map } = setup();
  storage.writeJson(ctx.preferencesFile, { a: 1 });
  assert.throws(() => stores.restoreStore(map, 'preferences', '../../etc/passwd'), /no longer exists/);
});
