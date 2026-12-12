'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePack, safeRelativePath } = require('../../lib/rulePacks/validate');
const { micronaut } = require('./helpers');

const problemsOf = (mutate) => { const p = micronaut(); mutate(p); const r = validatePack(p); return { ok: r.ok, text: r.problems.join(' | ') }; };

test('the example third-party pack is valid, has two tests, and gives no warnings', () => {
  const r = validatePack(micronaut());
  assert.equal(r.ok, true, r.problems.join('; '));
  assert.equal(r.tests.length, 2);
  assert.equal(r.ruleSets[0].kind, 'http');
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(validatePack({ ...micronaut(), tests: [] }).warnings, ['The pack has no tests, so it cannot show that it works.']);
});

test('manifest matrix: id, version, name, author and frameworks are all checked', () => {
  const cases = [
    [(p) => { p.manifest.id = 'Has Spaces'; }, /pack id/], [(p) => { p.manifest.id = '-x'; }, /pack id/], [(p) => { p.manifest.id = 'a'; }, /pack id/],
    [(p) => { p.manifest.version = '1.0'; }, /version/], [(p) => { p.manifest.name = ''; }, /needs a name/], [(p) => { p.manifest.author = '  '; }, /needs an author/],
    [(p) => { p.manifest.frameworks = []; }, /frameworks/], [(p) => { p.manifest.frameworks = Array(11).fill('x'); }, /frameworks/], [(p) => { delete p.manifest; }, /no manifest/],
  ];
  for (const [mutate, pattern] of cases) { const r = problemsOf(mutate); assert.equal(r.ok, false, String(mutate)); assert.match(r.text, pattern); }
});

test('shape matrix: unknown fields, missing or too many rule sets, and non-object packs', () => {
  assert.match(problemsOf((p) => { p.script = 'x'; }).text, /unknown top-level field "script"/);
  assert.match(problemsOf((p) => { p.rules = []; }).text, /1 to 10 rule sets/);
  assert.match(problemsOf((p) => { p.rules = Array(11).fill(p.rules[0]); }).text, /1 to 10 rule sets/);
  assert.match(problemsOf((p) => { p.rules = ['x']; }).text, /Rule set 1 is not an object/);
  for (const bad of [null, [], 'text', 5]) assert.equal(validatePack(bad).ok, false);
});

test('rule sets go through the normal validator and say which one is wrong', () => {
  assert.match(problemsOf((p) => { p.rules[0].fileExtensions = ['java']; }).text, /Rule set 1: File types/);
  assert.match(problemsOf((p) => { p.rules[0].classMarkers = []; }).text, /Rule set 1: Controller markers/);
  assert.match(problemsOf((p) => { p.rules[0].defaultMethod = 'FETCH'; }).text, /Rule set 1: The default HTTP method/);
});

test('malicious patterns are refused, wherever the pack puts them', () => {
  const evil = ['(a+)+$', '(a|a)*b', '(.*a){20}', '(\\w+\\s?)*$', '(x+x+)+y', 'a'.repeat(300), '(a)\\1', '[', '(?<n>a)\\k<n>'];
  for (const pattern of evil) {
    for (const field of ['skipFilePattern', 'skipPathPattern', 'versionPattern']) {
      const r = problemsOf((p) => { p.rules[0][field] = pattern; });
      assert.equal(r.ok, false, `${field}: ${pattern.slice(0, 20)}`);
      assert.match(r.text, /Rule set 1/);
    }
  }
  assert.equal(validatePack(micronaut()).ok, true, 'the safe patterns in the example are fine');
});

test('only plain JSON is accepted: no functions, prototype keys, huge numbers or deep nesting', () => {
  assert.match(problemsOf((p) => { p.manifest.run = () => 1; }).text, /not (plain )?JSON|not plain data/i);
  const proto = JSON.parse('{"manifest":{"id":"ok-pack","version":"1.0.0","name":"n","author":"a","frameworks":["f"],"__proto__":{"x":1}},"rules":[]}');
  assert.match(validatePack(proto).problems.join(' '), /reserved key "__proto__"/);
  assert.match(problemsOf((p) => { p.manifest.description = 'x'; p.rules[0].extra = { constructor: 1 }; }).text, /reserved key "constructor"/);
  assert.equal(validatePack({ ...micronaut(), tests: [{ n: Infinity }] }).ok, false);
  let deep = {}; const root = deep; for (let i = 0; i < 20; i++) { deep.x = {}; deep = deep.x; }
  assert.match(problemsOf((p) => { p.tests = [root]; }).text, /nested too deeply/);
});

test('size limits: a pack over 512 KB is refused', () => {
  const r = problemsOf((p) => { p.fixtures.big = { files: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}.txt`, 'x'.repeat(60 * 1024)])) }; });
  assert.equal(r.ok, false);
  assert.match(r.text, /larger than 512 KB/);
});

test('fixtures: only inert text under safe relative paths', () => {
  for (const bad of ['../x.txt', '/etc/passwd', 'a/../../b', 'C:\\x', 'a\\b', 'a//b', './x', 'a/./b', '', 'a\0b', 'a/b/c/d/e/f/g/h/i']) {
    assert.equal(safeRelativePath(bad), false, JSON.stringify(bad));
    assert.equal(problemsOf((p) => { p.fixtures.orders.files[bad] = 'x'; }).ok, false);
  }
  assert.equal(safeRelativePath('src/main/java/A.java'), true);
  assert.match(problemsOf((p) => { p.fixtures['bad name!'] = { files: { 'a.txt': 'x' } }; }).text, /Fixture name/);
  assert.match(problemsOf((p) => { p.fixtures.orders.files['a.txt'] = 'x'.repeat(70 * 1024); }).text, /at most 64 KB/);
  assert.match(problemsOf((p) => { p.fixtures.orders.files['a.txt'] = 5; }).text, /must be text/);
  assert.match(problemsOf((p) => { p.fixtures.orders.files = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}.txt`, 'x'])); }).text, /1 to 50 files/);
});

test('tests: they must name a real fixture and rule set, and list well-formed expected operations', () => {
  assert.match(problemsOf((p) => { p.tests[0].fixture = 'missing'; }).text, /Test 1 must name a fixture/);
  assert.match(problemsOf((p) => { p.tests[0].ruleSet = 3; }).text, /rule set that does not exist/);
  assert.match(problemsOf((p) => { p.tests[0].expectedOperations = [{ method: 'FETCH', path: '/x' }]; }).text, /expectedOperations/);
  assert.match(problemsOf((p) => { p.tests[0].expectedOperations = [{ method: 'GET', path: 'x' }]; }).text, /expectedOperations/);
  assert.match(problemsOf((p) => { p.tests = Array(21).fill(p.tests[0]); }).text, /at most 20/);
});

test('validating a pack never runs anything it contains', () => {
  const p = micronaut();
  p.fixtures.orders.files['src/main/java/Evil.java'] = 'Runtime.getRuntime().exec("rm -rf /"); require("child_process").execSync("touch /tmp/pwned-by-pack");';
  p.manifest.description = '${process.exit(1)} <script>alert(1)</script>';
  assert.equal(validatePack(p).ok, true, 'text is data');
  assert.equal(require('node:fs').existsSync('/tmp/pwned-by-pack'), false);
});
