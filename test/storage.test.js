const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const storage = require('../lib/storage');
const backup = require('../lib/storage/backup');

function dir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const listTmp = (d) => fs.readdirSync(d).filter((n) => n.endsWith('.tmp'));

test('atomic write replaces the file, leaves no temporary file and uses owner-only mode', (t) => {
  const d = dir(t); const f = path.join(d, 'a.json');
  storage.atomicWriteFileSync(f, '{"v":1}');
  storage.atomicWriteFileSync(f, '{"v":2}');
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":2}');
  assert.deepEqual(listTmp(d), []);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('a failure between writing and renaming keeps the previous content and removes the temporary file', (t) => {
  const d = dir(t); const f = path.join(d, 'a.json');
  storage.atomicWriteFileSync(f, '{"v":1}');
  const failing = { ...fs, renameSync() { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } };
  assert.throws(() => storage.atomicWriteFileSync(f, '{"v":2}', { fsImpl: failing }), /disk full/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":1}');
  assert.deepEqual(listTmp(d), []);
});

test('a failure while writing the temporary file keeps the previous content', (t) => {
  const d = dir(t); const f = path.join(d, 'a.json');
  storage.atomicWriteFileSync(f, '{"v":1}');
  const failing = { ...fs, writeSync() { throw new Error('write failed'); } };
  assert.throws(() => storage.atomicWriteFileSync(f, '{"v":2}', { fsImpl: failing }), /write failed/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":1}');
  assert.deepEqual(listTmp(d), []);
});

test('writeJson keeps the previous version as .bak and one copy per day', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json');
  storage.writeJson(f, { v: 1 });
  assert.equal(fs.existsSync(`${f}.bak`), false);
  storage.writeJson(f, { v: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), { v: 1 });
  const daily = fs.readdirSync(backup.backupDirectory(f));
  assert.equal(daily.length, 1);
  assert.match(daily[0], /^\d{4}-\d{2}-\d{2}\.json$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 2 });
});

test('daily copies are pruned to the newest N', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json');
  fs.writeFileSync(f, '{"v":0}');
  for (let day = 1; day <= 12; day += 1) {
    backup.rotate(f, { keep: 5, now: Date.UTC(2026, 0, day) });
  }
  const names = fs.readdirSync(backup.backupDirectory(f)).sort();
  assert.equal(names.length, 5);
  assert.equal(names[0], '2026-01-08.json');
  assert.equal(names[4], '2026-01-12.json');
});

test('a damaged main file never overwrites a good backup', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json');
  storage.writeJson(f, { v: 1 });
  storage.writeJson(f, { v: 2 });
  fs.writeFileSync(f, '{"v":');
  storage.writeJson(f, { v: 3 });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), { v: 1 });
});

for (const [label, damage] of [
  ['truncated', '{"v":'], ['garbage bytes', '\u0000\u0001\u0002 not json'], ['empty', ''],
]) {
  test(`reading a ${label} file restores the newest valid backup and records an event`, (t) => {
    const d = dir(t); const f = path.join(d, 'items.json');
    storage.clearEvents();
    storage.writeJson(f, { v: 1 });
    storage.writeJson(f, { v: 2 });
    fs.writeFileSync(f, damage);
    assert.deepEqual(storage.readJson(f), { v: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1 });
    const events = storage.getEvents();
    assert.equal(events.at(-1).type, 'recovered');
    assert.equal(events.at(-1).file, 'items.json');
    assert.ok(backup.listBackups(f).some((b) => b.id.startsWith('damaged-')), 'the damaged file is kept as a named snapshot');
  });
}

test('a file that parses but fails validation is recovered like a damaged one', (t) => {
  const d = dir(t); const f = path.join(d, 'list.json');
  storage.writeJson(f, [1, 2]);
  storage.writeJson(f, [1, 2, 3]);
  fs.writeFileSync(f, '{"not":"a list"}');
  assert.deepEqual(storage.readJson(f, { validate: Array.isArray }), [1, 2]);
});

test('a missing file throws ENOENT; a damaged file with no backup throws the parse error', (t) => {
  const d = dir(t);
  assert.throws(() => storage.readJson(path.join(d, 'none.json')), (e) => e.code === 'ENOENT');
  const f = path.join(d, 'bad.json');
  fs.writeFileSync(f, '{oops');
  assert.throws(() => storage.readJson(f), SyntaxError);
  assert.equal(storage.getEvents().at(-1).type, 'unrecoverable');
});

test('restore and reset keep a snapshot of the current content first', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json');
  storage.writeJson(f, { v: 1 });
  storage.writeJson(f, { v: 2 });
  storage.restore(f, 'previous');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1 });
  assert.ok(backup.listBackups(f).some((b) => b.id.startsWith('before-restore-')));
  storage.reset(f);
  assert.equal(fs.existsSync(f), false);
  assert.ok(backup.listBackups(f).some((b) => b.id.startsWith('before-reset-')));
  assert.throws(() => storage.restore(f, 'nope'), /no longer exists/);
});

test('migrations run in order, dry-run writes nothing, and a snapshot is kept before the real run', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json'); const meta = path.join(d, 'meta.json');
  fs.writeFileSync(f, JSON.stringify({ names: ['a', 'b'] }));
  const make = () => storage.createMigrator({ metaFile: meta, stores: { items: { file: f, version: 2, migrations: [
    { from: 0, to: 1, up: (data) => ({ items: data.names.map((name) => ({ name })) }) },
    { from: 1, to: 2, up: (data) => ({ ...data, schema: 2 }) },
  ] } } });
  assert.deepEqual(make().plan()[0].steps, ['0->1', '1->2']);
  const dry = make().run({ dryRun: true });
  assert.equal(dry[0].status, 'would-migrate');
  assert.equal(dry[0].changed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { names: ['a', 'b'] });
  assert.equal(fs.existsSync(meta), false);
  const real = make().run();
  assert.equal(real[0].status, 'migrated');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { items: [{ name: 'a' }, { name: 'b' }], schema: 2 });
  assert.equal(JSON.parse(fs.readFileSync(meta, 'utf8')).stores.items.version, 2);
  assert.ok(backup.listBackups(f).some((b) => b.id.startsWith('before-v0-to-v2-')));
  assert.equal(make().run()[0].status, 'current');
});

test('a failing migration leaves the data and version untouched', (t) => {
  const d = dir(t); const f = path.join(d, 'items.json'); const meta = path.join(d, 'meta.json');
  fs.writeFileSync(f, '{"a":1}');
  const m = storage.createMigrator({ metaFile: meta, stores: { items: { file: f, version: 1, migrations: [{ from: 0, to: 1, up() { throw new Error('boom'); } }] } } });
  const report = m.run();
  assert.equal(report[0].status, 'failed');
  assert.match(report[0].error, /boom/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":1}');
  assert.equal(fs.existsSync(meta), false);
});

test('a missing store only gets its version recorded; a gap in the migration chain is reported', (t) => {
  const d = dir(t); const meta = path.join(d, 'meta.json');
  const ok = storage.createMigrator({ metaFile: meta, stores: { gone: { file: path.join(d, 'gone.json'), version: 3, migrations: [] } } });
  assert.equal(ok.run()[0].status, 'failed');
  const none = storage.createMigrator({ metaFile: meta, stores: { gone: { file: path.join(d, 'gone.json'), version: 1, migrations: [{ from: 0, to: 1, up: (x) => x }] } } });
  assert.equal(none.run()[0].status, 'migrated');
  assert.equal(JSON.parse(fs.readFileSync(meta, 'utf8')).stores.gone.version, 1);
});
