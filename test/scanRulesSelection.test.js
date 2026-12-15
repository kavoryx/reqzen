const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sel = require('../lib/scanRulesSelection');

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-sel-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const presets = [{ id: 'spring', rules: { name: 'Spring', a: 1, b: [1, 2] } }, { id: 'nestjs', rules: { name: 'Nest' } }];

test('nothing saved: the defaults, and the file is not created by reading', (t) => {
  const file = path.join(tmp(t), 'sel.json');
  const r = sel.read(file);
  assert.deepEqual([r.exists, r.last, r.http.presetId, r.graphql.presetId], [false, 'http', '', '']);
  assert.equal(fs.existsSync(file), false);
});

test('the choice is written, read back, and remembers which kind was saved last', (t) => {
  const file = path.join(tmp(t), 'sel.json');
  sel.write(file, 'http', 'nestjs');
  sel.write(file, 'graphql', 'graphql-spring');
  const r = sel.read(file);
  assert.deepEqual([r.exists, r.last, r.http.presetId, r.graphql.presetId], [true, 'graphql', 'nestjs', 'graphql-spring']);
  assert.ok(!('exists' in JSON.parse(fs.readFileSync(file, 'utf8'))), 'the flag is not stored');
});

test('damaged or hostile files fall back to the defaults; ids are validated', (t) => {
  const file = path.join(tmp(t), 'sel.json');
  fs.writeFileSync(file, '{ not json');
  assert.equal(sel.read(file).exists, false);
  fs.writeFileSync(file, JSON.stringify({ last: '../x', http: { presetId: '../../etc/passwd' }, graphql: { presetId: 'ok-id' } }));
  const r = sel.read(file);
  assert.deepEqual([r.last, r.http.presetId, r.graphql.presetId], ['http', '', 'ok-id']);
  sel.write(file, 'graphql', 'bad id with spaces');
  assert.equal(sel.read(file).graphql.presetId, '');
  assert.deepEqual(sel.write(null, 'http', 'x').http, { presetId: '' });
});

test('describe: an exact preset match, an edited preset, custom rules, and the untouched default', () => {
  const same = { name: 'Spring', b: [1, 2], a: 1 };
  assert.deepEqual(sel.describe({ kind: 'http', saved: same, active: same, presets, remembered: '' }), { presetId: 'spring', name: 'Spring', modified: false, explicit: true });
  const edited = { name: 'Spring', a: 2 };
  assert.deepEqual(sel.describe({ kind: 'http', saved: edited, active: edited, presets, remembered: 'spring' }), { presetId: 'spring', name: 'Spring', modified: true, explicit: true });
  const custom = { name: 'Mine' };
  assert.equal(sel.describe({ kind: 'http', saved: custom, active: custom, presets, remembered: '' }).presetId, 'custom');
  const fallback = sel.describe({ kind: 'graphql', saved: null, active: { name: 'DGS' }, presets: [], remembered: '' });
  assert.deepEqual([fallback.presetId, fallback.explicit], ['graphql-dgs', false]);
  assert.equal(sel.describe({ kind: 'http', saved: null, active: presets[0].rules, presets, remembered: 'nestjs' }).presetId, 'spring', 'what the saved rules equal beats an old remembered id');
});

test('rule sets compare by content, not by key order', () => {
  assert.equal(sel.sameRules({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 }), true);
  assert.equal(sel.sameRules({ a: 1 }, { a: 2 }), false);
  assert.equal(sel.sameRules(undefined, null), true);
});
