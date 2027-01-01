// "When the same projects are scanned again": keep every scan (default) or replace the older scan and keep its name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');

const books = path.join(__dirname, '..', 'fixtures', 'graphql-spring-sample');
const alerts = path.join(__dirname, '..', 'fixtures', 'spring-placeholder-sample');
const scan = (app, folder, service) => app.call('github:scan', { mode: 'folder', sources: [{ repo: folder, service, exclude: [] }], generateDocs: false, refresh: true });
const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-rescan-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const names = async (app) => (await app.call('snapshot:list')).snapshots.map((s) => s.name);

test('the default keeps both scans of the same projects', async (t) => {
  const app = await loadMain({ userData: temp(t) });
  assert.equal((await app.call('preferences:get')).preferences.rescanMode, 'keep');
  await scan(app, books, 'books-service');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await scan(app, books, 'books-service');
  assert.equal((await names(app)).length, 2);
});

test('replace: a rescan replaces the older scan of the same projects, keeps its name, and leaves other sources alone', async (t) => {
  const userData = temp(t);
  const app = await loadMain({ userData });
  await app.call('preferences:save', { preferences: { rescanMode: 'replace' } });
  assert.equal((await app.call('preferences:get')).preferences.rescanMode, 'replace');
  await scan(app, alerts, 'alerts-service');
  await scan(app, books, 'books-service');
  const first = (await app.call('snapshot:list')).snapshots.find((s) => s.name.includes('books-service'));
  await app.call('snapshot:rename', { id: first.id, name: 'Books (prod)' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await scan(app, books, 'books-service');
  const list = await app.call('snapshot:list');
  assert.equal(list.snapshots.length, 2, 'the older scan was replaced, the other project stays');
  assert.deepEqual((await names(app)).sort(), ['Books (prod)', 'Source scan: alerts-service']);
  assert.equal(list.snapshots.find((s) => s.id === list.activeId).name, 'Books (prod)', 'the new scan is the open one');
  // After a restart the same holds.
  const again = await loadMain({ userData });
  assert.equal((await names(again)).length, 2);
});

test('replace: an automatic name is also handed over, and scanning something else is never replaced', async (t) => {
  const app = await loadMain({ userData: temp(t) });
  await app.call('preferences:save', { preferences: { rescanMode: 'replace' } });
  await scan(app, books, 'books-service');
  await new Promise((resolve) => setTimeout(resolve, 20));
  await scan(app, books, 'books-service');
  assert.deepEqual(await names(app), ['Source scan: books-service']);
  await scan(app, alerts, 'alerts-service');
  assert.equal((await names(app)).length, 2);
});

test('an unknown value of the setting falls back to keep', async (t) => {
  const app = await loadMain({ userData: temp(t) });
  await app.call('preferences:save', { preferences: { rescanMode: 'delete-everything' } });
  assert.equal((await app.call('preferences:get')).preferences.rescanMode, 'keep');
});
