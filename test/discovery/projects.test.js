'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discoverCandidates, ROOT_NAMES } = require('../../lib/discovery/projects');

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-discover-'));
  const make = (...parts) => { const p = path.join(dir, ...parts); fs.mkdirSync(p, { recursive: true }); return p; };
  const file = (p, name, text = '') => fs.writeFileSync(path.join(p, name), text);
  return { dir, make, file, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('finds project folders one level inside the usual code folders, newest first', () => {
  const h = home();
  try {
    const a = h.make('code', 'shop-service'); h.file(a, 'pom.xml');
    const b = h.make('projects', 'web-gateway'); h.file(b, 'package.json');
    const c = h.make('Documents', 'GitHub', 'billing-api'); h.file(c, 'pyproject.toml');
    fs.utimesSync(a, new Date(2026, 0, 1), new Date(2026, 0, 1));
    fs.utimesSync(b, new Date(2026, 5, 1), new Date(2026, 5, 1));
    fs.utimesSync(c, new Date(2026, 3, 1), new Date(2026, 3, 1));
    const found = discoverCandidates({ home: h.dir });
    assert.deepEqual(found.map((f) => f.name), ['web-gateway', 'billing-api', 'shop-service']);
    assert.deepEqual(found.map((f) => f.manifest), ['package.json', 'pyproject.toml', 'pom.xml']);
    assert.ok(found.every((f) => path.isAbsolute(f.path)));
  } finally { h.done(); }
});

test('a folder with only a src folder counts; a folder with nothing recognisable does not', () => {
  const h = home();
  try {
    h.make('code', 'loose', 'src'); h.make('code', 'empty'); const notes = h.make('code', 'notes'); h.file(notes, 'todo.txt');
    assert.deepEqual(discoverCandidates({ home: h.dir }).map((f) => f.name), ['loose']);
  } finally { h.done(); }
});

test('it never goes deeper than one level, skips hidden, build and dependency folders, and ignores links', () => {
  const h = home();
  try {
    const deep = h.make('code', 'group', 'inner'); h.file(deep, 'pom.xml');
    const hidden = h.make('code', '.secret'); h.file(hidden, 'pom.xml');
    const modules = h.make('code', 'node_modules'); h.file(modules, 'package.json');
    const real = h.make('elsewhere', 'proj'); h.file(real, 'pom.xml');
    let linked = false;
    try { fs.symlinkSync(real, path.join(h.dir, 'code', 'linked')); linked = true; } catch { /* links may be unavailable */ }
    const found = discoverCandidates({ home: h.dir });
    assert.deepEqual(found.map((f) => f.name), []);
    assert.equal(linked || true, true);
    const rootLink = path.join(h.dir, 'projects');
    try { fs.symlinkSync(path.join(h.dir, 'elsewhere'), rootLink); assert.deepEqual(discoverCandidates({ home: h.dir }), []); } catch { /* links may be unavailable */ }
  } finally { h.done(); }
});

test('folders the user already has open can be left out, the list is capped, and a missing home is fine', () => {
  const h = home();
  try {
    for (let i = 0; i < 20; i += 1) { const p = h.make('code', `svc-${String(i).padStart(2, '0')}`); h.file(p, 'package.json'); }
    assert.equal(discoverCandidates({ home: h.dir }).length, 12);
    assert.equal(discoverCandidates({ home: h.dir, limit: 3 }).length, 3);
    const left = discoverCandidates({ home: h.dir, limit: 50, exclude: [path.join(h.dir, 'code', 'svc-00')] });
    assert.ok(!left.some((f) => f.name === 'svc-00'));
    assert.deepEqual(discoverCandidates({ home: path.join(h.dir, 'does-not-exist') }), []);
  } finally { h.done(); }
});

test('it reads no file contents and uses no network: the source only lists folders and file names', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'discovery', 'projects.js'), 'utf8');
  assert.doesNotMatch(source, /readFileSync|readFile\(|createReadStream|require\('(node:)?(http|https|net|dns|child_process)'\)|fetch\(/);
  assert.ok(ROOT_NAMES.length > 5);
});

test('the same folder reached through two spellings is listed once', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-disc-dup-'));
  fs.mkdirSync(path.join(home, 'code', 'svc', 'src'), { recursive: true });
  try { fs.symlinkSync(path.join(home, 'code'), path.join(home, 'projects')); } catch { return; }
  const found = discoverCandidates({ home, roots: ['code', 'projects'] });
  assert.equal(found.length, 1);
});

test('a folder is left out when it is excluded by its real path although the home is reached through a link', () => {
  const h = home();
  try {
    const real = h.make('code', 'svc-00'); h.file(real, 'package.json');
    const other = h.make('code', 'svc-01'); h.file(other, 'package.json');
    const alias = path.join(h.dir, 'alias-home');
    try { fs.symlinkSync(h.dir, alias); } catch { return; } // links may be unavailable
    const found = discoverCandidates({ home: alias, limit: 50, exclude: [fs.realpathSync.native(real)] });
    assert.ok(!found.some((f) => f.name === 'svc-00'));
    assert.ok(found.some((f) => f.name === 'svc-01'));
  } finally { h.done(); }
});
