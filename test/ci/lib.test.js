'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const lib = require('../../ci/action/lib');

const ACTION = path.join(__dirname, '..', '..', 'ci', 'action');
const base = { INPUT_FLOW: 'f.json', INPUT_ENVIRONMENT: 'Staging', INPUT_CATALOG: 'snap.json' };
const run = (over = {}) => ({ command: 'run', flow: { name: 'smoke' }, environment: { name: 'Staging', production: false }, summary: { passed: 1, failed: 1, blocked: 0, skipped: 0, total: 2, durationMs: 5 },
  iterations: [{ index: 1, status: 'failed', steps: [{ id: 's1', method: 'GET', path: '/a', status: 200, outcome: 'passed', message: '' }, { id: 's2', method: 'POST', path: '/b', status: 500, outcome: 'failed', message: 'HTTP 500' }] }], ...over });

test('inputs: a valid set is read, defaults apply, and each kind of mistake is a configuration error', () => {
  const ok = lib.readInputs(base);
  assert.equal(ok.failOn, 'breaking'); assert.equal(ok.comment, true); assert.equal(ok.allowWrite, false); assert.equal(ok.reportDir, 'reqzen-report');
  assert.equal(lib.readInputs({ ...base, INPUT_ALLOW_WRITE: 'true', INPUT_COMMENT: 'false' }).allowWrite, true);
  assert.equal(lib.readInputs({ ...base, INPUT_COMMENT: 'false' }).comment, false);
  const bad = [
    [{}, /Give a flow/], [{ INPUT_FLOW: 'f' }, /environment/], [{ INPUT_FLOW: 'f', INPUT_ENVIRONMENT: 'e' }, /catalog/],
    [{ ...base, INPUT_FAIL_ON: 'sometimes' }, /fail-on/], [{ ...base, INPUT_ALLOW_ENV: 'a; rm -rf /' }, /allow-env/], [{ ...base, INPUT_ALLOW_ENV: '$(whoami)' }, /allow-env/],
    [{ ...base, INPUT_ENVIRONMENT: 'e"; x' }, /environment/], [{ ...base, INPUT_RULES: '../x' }, /rules/], [{ ...base, INPUT_SERVICE: '`x`' }, /service/], [{ ...base, INPUT_FLOW_NAME: '--x\n' }, /flow-name/],
    [{ INPUT_BASELINE: 'b.json' }, /current snapshot/],
  ];
  for (const [env, pattern] of bad) assert.throws(() => lib.readInputs(env), (e) => e instanceof lib.ActionError && e.exitCode === 3 && pattern.test(e.message), JSON.stringify(env));
});

test('paths are kept inside the repository', () => {
  assert.equal(lib.inside('/repo', 'a/b.json', 'x'), path.resolve('/repo/a/b.json'));
  assert.equal(lib.inside('/repo', '', 'x'), '');
  for (const bad of ['../etc/passwd', '/etc/passwd', 'a/../../b']) assert.throws(() => lib.inside('/repo', bad, 'flow'), /inside the repository/);
});

test('exit codes: configuration first, then policy, a failed test, then drift', () => {
  assert.equal(lib.exitFor([0, 0]), 0);
  assert.equal(lib.exitFor([2, 1]), 1);
  assert.equal(lib.exitFor([1, 4]), 4);
  assert.equal(lib.exitFor([4, 3, 2]), 3);
  assert.equal(lib.exitFor([2]), 2);
  assert.equal(lib.exitFor([9]), 3, 'an unknown code is a problem');
  assert.equal(lib.exitFor([]), 0);
});

test('secrets are found by name: the Reqzen tokens and the GitHub token, nothing else', () => {
  const found = lib.secretsFrom({ REQZEN_TOKEN: 'aaaa1111', REQZEN_TOKEN_STAGING: 'bbbb2222', GITHUB_TOKEN: 'cccc3333', OTHER: 'dddd4444', REQZEN_TOKEN_X: 'x' });
  assert.deepEqual(found.sort(), ['aaaa1111', 'bbbb2222', 'cccc3333']);
});

test('summary: counts, a step table, drift, and a verdict word for every exit code; production is labelled', () => {
  const text = lib.buildSummary({ run: run({ environment: { name: 'Prod', production: true } }), drift: null, exit: 1 });
  assert.ok(text.startsWith(lib.MARKER));
  assert.match(text, /## Reqzen: Failed/);
  assert.match(text, /in \*\*Prod\*\* \(production\)/);
  assert.match(text, /1 passed, 1 failed, 0 blocked, 0 skipped\./);
  assert.match(text, /\| s2 POST \/b \| Failed \| 500 \| HTTP 500 \|/);
  for (const [exit, word] of [[0, 'Passed'], [2, 'Drift found'], [3, 'Configuration problem'], [4, 'Blocked by policy']]) assert.match(lib.buildSummary({ run: null, drift: null, exit }), new RegExp(`## Reqzen: ${word}`));
  assert.match(lib.buildSummary({ run: null, drift: null, exit: 3 }), /Nothing ran/);
  const drift = { baselineOperations: 3, currentOperations: 2, failOn: 'breaking', removed: [{ method: 'GET', path: '/x' }], changed: [], added: [], graphql: [{ severity: 'breaking', message: 'field removed' }], drift: true, failed: true };
  const withDrift = lib.buildSummary({ run: null, drift, exit: 2 });
  assert.match(withDrift, /Removed \(1\):\n- `GET \/x` \(breaking\)/);
  assert.match(withDrift, /GraphQL \(1\):\n- breaking: field removed/);
  assert.match(withDrift, /Drift fails the check/);
});

test('summary: markup, tables, mentions and newlines in report text cannot change the comment', () => {
  const evil = run({ flow: { name: 'x | y\n@everyone <script>alert(1)</script> `code`' } });
  evil.iterations[0].steps[1].message = 'a | b\n| fake | row |\n@octocat <img src=x onerror=1>';
  const text = lib.buildSummary({ run: evil, drift: null, exit: 1 });
  assert.equal(text.toLowerCase().includes('<script>'), false);
  assert.equal(text.toLowerCase().includes('<img'), false);
  assert.doesNotMatch(text, /@everyone|@octocat/);
  assert.doesNotMatch(text, /\n\| fake \| row \|/);
  assert.equal(text.split('\n').filter((l) => l.startsWith('| s2')).length, 1, 'the row stays one line');
});

test('summary: a backslash before a table separator cannot escape the separator escape', () => {
  assert.equal(lib.md('a\\|b'), 'a\\\\\\|b');
  assert.equal(lib.md(`${'a'.repeat(299)}\\`), `${'a'.repeat(299)}\\\\`);
});

test('summary: a long report is capped in rows and in size', () => {
  const steps = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, method: 'GET', path: `/p/${'x'.repeat(250)}`, status: 200, outcome: 'passed', message: 'y'.repeat(250) }));
  const text = lib.buildSummary({ run: run({ iterations: [{ index: 1, status: 'passed', steps }] }), drift: null, exit: 0 });
  assert.ok(text.length <= lib.MAX_COMMENT);
  assert.match(text, /more steps are in the report|shortened/);
});

test('action.yml: every input reaches the script as INPUT_*, no input can carry a secret, and the token is documented as an environment variable', () => {
  const yml = fs.readFileSync(path.join(ACTION, 'action.yml'), 'utf8');
  const inputs = [...yml.slice(yml.indexOf('inputs:'), yml.indexOf('outputs:')).matchAll(/^  ([a-z-]+):$/gm)].map((m) => m[1]);
  assert.ok(inputs.length >= 15);
  for (const name of inputs) assert.match(yml, new RegExp(`INPUT_${name.toUpperCase().replace(/-/g, '_')}: \\$\\{\\{ inputs\\.${name} \\}\\}`), name);
  assert.equal(inputs.some((n) => /token|secret|password|key/.test(n)), false, 'there is no input for a secret');
  assert.match(yml, /REQZEN_TOKEN: \$\{\{ secrets\./);
  assert.match(yml, /using: composite/);
  assert.match(yml, /node "\$\{\{ github\.action_path \}\}\/index\.js"/);
  assert.doesNotMatch(yml, /\$\{\{ inputs\.[a-z-]+ \}\}"?\s*$/m.source.length ? /run: .*\$\{\{ inputs\./ : /x^/, 'inputs are never put into the command line');
});

test('the example workflow keeps secrets in the secret store, pins to read permissions, and uploads the report', () => {
  const yml = fs.readFileSync(path.join(ACTION, 'example-workflow.yml'), 'utf8');
  assert.match(yml, /REQZEN_TOKEN_STAGING: \$\{\{ secrets\./);
  assert.match(yml, /permissions:\n  contents: read/);
  assert.match(yml, /if: always\(\)/);
  assert.match(yml, /actions\/upload-artifact@/);
  assert.doesNotMatch(yml, /pull_request_target/);
  assert.doesNotMatch(yml, /(ghp|ghs|gho)_[A-Za-z0-9]{20,}/);
});
