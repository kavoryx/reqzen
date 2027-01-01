// A source (the result of a scan or an opened file) can be given a name of the person's own. Runs the real main
// process, so every call also goes through the same payload check as the app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');

const fixtures = path.join(__dirname, '..', 'fixtures');
const books = path.join(fixtures, 'graphql-spring-sample');
const alerts = path.join(fixtures, 'spring-placeholder-sample');
const scan = (app, folder, service, extra = {}) => app.call('github:scan', { mode: 'folder', sources: [{ repo: folder, service, exclude: [] }], generateDocs: false, refresh: true, ...extra });
const profile = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-rename-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('a scanned source is named after its projects and can be renamed', async (t) => {
  const userData = profile(t);
  const app = await loadMain({ userData });
  await scan(app, books, 'books-service');
  const before = await app.call('snapshot:list');
  assert.equal(before.snapshots.length, 1);
  assert.equal(before.snapshots[0].name, 'Source scan: books-service');
  const id = before.snapshots[0].id;
  const renamed = await app.call('snapshot:rename', { id, name: '  Horizon   Books  ' });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.snapshot.name, 'Horizon Books', 'blanks are trimmed and collapsed');
  const after = await app.call('snapshot:list');
  assert.equal(after.snapshots[0].name, 'Horizon Books');
  assert.equal(after.snapshots[0].operationCount, before.snapshots[0].operationCount);
  assert.equal((await app.call('snapshot:select', { id })).snapshot.name, 'Horizon Books');
});

test('the chosen name survives a restart and a rescan of the same projects, even when the content changed', async (t) => {
  const userData = profile(t);
  const copy = path.join(profile(t), 'books');
  fs.cpSync(books, copy, { recursive: true });
  const first = await loadMain({ userData });
  await scan(first, copy, 'books-service');
  const id = (await first.call('snapshot:list')).snapshots[0].id;
  await first.call('snapshot:rename', { id, name: 'Books (prod)' });

  const second = await loadMain({ userData });
  assert.equal((await second.call('snapshot:list')).snapshots[0].name, 'Books (prod)', 'kept after a restart');
  // Every scan carries its own time, so a rescan is a new snapshot; it takes over the name chosen for the same projects.
  await scan(second, copy, 'books-service');
  const same = await second.call('snapshot:list');
  assert.equal(same.snapshots.find((s) => s.id === same.activeId).name, 'Books (prod)', 'a rescan keeps the chosen name');

  // The code changed: a new snapshot is made, and it takes over the name chosen for the same projects.
  const controller = path.join(copy, 'src', 'main', 'java', 'com', 'example', 'books', 'BookController.java');
  fs.writeFileSync(controller, fs.readFileSync(controller, 'utf8').replace('public Book book(', 'public Book bookById('));
  fs.appendFileSync(path.join(copy, 'src', 'main', 'resources', 'graphql', 'schema.graphqls'), '\nextend type Query { shelf: [Book] }\n');
  await scan(second, copy, 'books-service');
  const changed = await second.call('snapshot:list');
  assert.ok(changed.snapshots.length >= 1);
  assert.ok(changed.snapshots.every((s) => s.name === 'Books (prod)'), JSON.stringify(changed.snapshots.map((s) => s.name)));
  const active = changed.snapshots.find((s) => s.id === changed.activeId);
  assert.equal(active.name, 'Books (prod)', 'the open source keeps the chosen name');
});

test('a scan of other projects keeps its own automatic name', async (t) => {
  const app = await loadMain({ userData: profile(t) });
  await scan(app, books, 'books-service');
  const id = (await app.call('snapshot:list')).snapshots[0].id;
  await app.call('snapshot:rename', { id, name: 'My books' });
  await scan(app, alerts, 'alerts-service');
  const names = (await app.call('snapshot:list')).snapshots.map((s) => s.name).sort();
  assert.deepEqual(names, ['My books', 'Source scan: alerts-service']);
});

test('names that cannot be used are refused with a reason, and nothing changes', async (t) => {
  const app = await loadMain({ userData: profile(t) });
  await scan(app, books, 'books-service');
  await scan(app, alerts, 'alerts-service');
  const [a, b] = (await app.call('snapshot:list')).snapshots;
  for (const bad of ['', '   ', '\n\t', 'x'.repeat(81)]) {
    const r = await app.call('snapshot:rename', { id: a.id, name: bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.problems[0], /1 to 80 characters/);
  }
  const taken = await app.call('snapshot:rename', { id: a.id, name: b.name.toUpperCase() });
  assert.equal(taken.ok, false);
  assert.match(taken.problems[0], /already has this name/);
  assert.equal((await app.call('snapshot:rename', { id: 'nope', name: 'Valid' })).ok, false);
  assert.deepEqual((await app.call('snapshot:list')).snapshots.map((s) => s.name), [a.name, b.name]);
  // The payload check refuses anything but text.
  assert.throws(() => app.call('snapshot:rename', { id: a.id, name: 5 }), /not valid/);
  assert.throws(() => app.call('snapshot:rename', { id: a.id, name: 'ok', extra: true }), /not valid/);
});

test('control characters in a name become spaces, so a name is always one line', async (t) => {
  const app = await loadMain({ userData: profile(t) });
  await scan(app, books, 'books-service');
  const id = (await app.call('snapshot:list')).snapshots[0].id;
  const r = await app.call('snapshot:rename', { id, name: 'Line one\nLine\ttwo\u0000' });
  assert.equal(r.snapshot.name, 'Line one Line two');
});
