// Acceptance of step S68: a release build cannot complete with an unknown or incompatible licence.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { evaluate, classify, check, notices, readLock } = require('../../build/licenses');

const policy = { allow: ['MIT', 'ISC', 'Apache-2.0'], devAllow: ['MPL-2.0'], deny: ['GPL-3.0', 'AGPL-3.0'], bundled: ['react'], exceptions: { 'legacy-thing@1.0.0': 'Approved by the control owner, ticket 123' } };
const lockOf = (packages) => ({ lockfileVersion: 3, packages: { '': { name: 'x' }, ...Object.fromEntries(Object.entries(packages).map(([name, p]) => [`node_modules/${name}`, p])) } });

test('SPDX expressions: OR needs one allowed side, AND needs both, parentheses and WITH are understood', () => {
  const ok = (id) => ['MIT', 'ISC'].includes(id);
  assert.equal(evaluate('MIT', ok), true);
  assert.equal(evaluate('GPL-3.0 OR MIT', ok), true);
  assert.equal(evaluate('GPL-3.0 AND MIT', ok), false);
  assert.equal(evaluate('(MIT OR ISC) AND ISC', ok), true);
  assert.equal(evaluate('MIT WITH Classpath-exception-2.0', ok), true);
  assert.equal(evaluate('MIT OR', ok), false, 'a broken expression is never accepted');
  assert.equal(evaluate('', ok), false);
});

test('allowed, denied, unknown, dev-only and excepted packages are told apart', () => {
  const c = (over) => classify({ name: 'p', version: '1.0.0', license: 'MIT', dev: false, ...over }, policy).status;
  assert.equal(c({}), 'allowed');
  assert.equal(c({ license: 'GPL-3.0' }), 'denied');
  assert.equal(c({ license: 'AGPL-3.0 OR GPL-3.0' }), 'denied');
  assert.equal(c({ license: '' }), 'unknown');
  assert.equal(c({ license: 'UNLICENSED' }), 'unknown');
  assert.equal(c({ license: 'SEE LICENSE IN LICENSE.txt' }), 'unknown');
  assert.equal(c({ license: 'Some-Custom-Licence-1.0' }), 'unknown');
  assert.equal(c({ license: 'MPL-2.0', dev: true }), 'allowed', 'a build tool may use a weak-copyleft licence');
  assert.equal(c({ license: 'MPL-2.0', dev: false }), 'denied', 'a shipped package must use the strict list');
  assert.equal(c({ license: 'MPL-2.0', dev: true, name: 'react' }), 'denied', 'a dev package that is bundled into the app is held to the strict list');
  assert.equal(c({ name: 'legacy-thing', license: '', version: '1.0.0' }), 'excepted');
});

test('the gate fails on a planted unknown licence and on a planted incompatible one, and passes a clean lockfile', () => {
  const clean = lockOf({ a: { version: '1.0.0', license: 'MIT' }, b: { version: '2.0.0', license: 'Apache-2.0', dev: true } });
  assert.equal(check(clean, policy).ok, true);
  const unknown = check(lockOf({ a: { version: '1.0.0', license: 'MIT' }, mystery: { version: '1.0.0' } }), policy);
  assert.deepEqual([unknown.ok, unknown.failures.map((f) => f.name)], [false, ['mystery']]);
  const bad = check(lockOf({ copyleft: { version: '1.0.0', license: 'GPL-3.0' } }), policy);
  assert.deepEqual([bad.ok, bad.failures[0].status], [false, 'denied']);
});

test('the command line exits non-zero for a bad command (what stops the release build) and zero for this repository', () => {
  const script = path.join(__dirname, '..', '..', 'build', 'licenses.js');
  const repo = spawnSync(process.execPath, [script, 'check'], { encoding: 'utf8' });
  assert.equal(repo.status, 0, repo.stderr);
  assert.equal(spawnSync(process.execPath, [script, 'nonsense'], { encoding: 'utf8' }).status, 2);
});

test('notices list shipped packages with the draft marker, include licence text when installed, and are stable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-lic-'));
  try {
    fs.mkdirSync(path.join(dir, 'react'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'react', 'LICENSE'), 'MIT License\r\nCopyright (c) Example\r\n');
    const lock = lockOf({ react: { version: '19.0.0', license: 'MIT', dev: true }, 'build-tool': { version: '1.0.0', license: 'MIT', dev: true }, runtime: { version: '3.0.0', license: 'ISC' } });
    const text = notices(lock, policy, { nodeModules: dir });
    assert.match(text, /Draft only\. Review required by Legal, Compliance, or relevant Omnissa control owner\./);
    assert.match(text, /## react 19\.0\.0/);
    assert.match(text, /Copyright \(c\) Example/);
    assert.match(text, /## runtime 3\.0\.0/);
    assert.doesNotMatch(text, /build-tool/, 'dev-only tools are not shipped');
    assert.equal(notices(lock, policy, { nodeModules: dir }), text);
    assert.deepEqual(readLock(lock).map((p) => p.name), ['build-tool', 'react', 'runtime']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
