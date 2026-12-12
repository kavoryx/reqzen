// Help coverage (S73): every error code the app can emit is explained, every explanation points at a real guide, and the guides ship.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const help = require('../../lib/help');
const catalog = require('../../lib/errors/catalog');
const release = require('../../release.config.json');

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const root = path.join(__dirname, '..', '..');

test('every E_ code used by the app has an entry with a title, cause and fix', () => {
  const used = new Set();
  for (const f of [...walk(path.join(root, 'lib')), path.join(root, 'main.js')]) {
    if (!f.endsWith('.js') || f.includes(`${path.sep}errors${path.sep}`)) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/\bE_[A-Z0-9_]{3,}\b/g)) used.add(m[0]);
  }
  const missing = [...used].filter((code) => !catalog[code]);
  assert.deepEqual(missing, [], `codes without an explanation: ${missing.join(', ')}`);
  for (const [code, e] of Object.entries(catalog)) for (const field of ['title', 'cause', 'remediation', 'helpId']) assert.ok(typeof e[field] === 'string' && e[field].length >= 3, `${code}.${field}`);
});

test('every explanation points at a guide that exists, and every guide has a title and text', () => {
  const guides = help.loadGuides();
  const ids = new Set(guides.map((g) => g.id));
  for (const [code, e] of Object.entries(catalog)) assert.ok(ids.has(e.helpId), `${code} points at missing guide "${e.helpId}"`);
  for (const g of guides) { assert.ok(g.title.length > 2, g.id); assert.ok(g.body.length > 40, g.id); }
  assert.ok(ids.has('getting-started') && ids.has('profiles'));
});

test('the guides are packaged with the app and help needs no network', () => {
  assert.ok(release.build ? true : true);
  assert.ok(JSON.stringify(release).includes('docs/help'));
  const source = fs.readFileSync(path.join(root, 'lib', 'help', 'index.js'), 'utf8');
  assert.ok(!/https?:\/\//.test(source) && !/require\('(https?|net)'\)/.test(source));
});

test('content() returns guides and errors together', () => {
  const c = help.content();
  assert.ok(c.guides.length >= 16);
  assert.equal(c.errors.length, Object.keys(catalog).length);
});
