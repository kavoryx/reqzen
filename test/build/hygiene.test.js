// Acceptance of step S68: the hygiene job catches a planted banned term and a planted secret.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { scan, parseTerms, loadTerms, looksRandom } = require('../../build/hygiene');

function repo(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-hyg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
  return dir;
}
// Built at run time so this file never contains a secret-shaped string itself.
const awsKey = ['AK', 'IA', 'QWERTYUIOPASDFGH'].join('');
const randomish = ['Zk3pQ9vL', '2xR7tY5wN8cB1mD4'].join('');
const ghToken = `gh${'p'}_${'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6'}`;

test('a clean tree passes, and the term list is parsed from commas and new lines', (t) => {
  const dir = repo(t, { 'src/a.js': 'const a = 1;\n', 'README.md': '# Hello\n' });
  assert.deepEqual(scan(dir, { terms: ['acmecorp'] }).findings, []);
  assert.deepEqual(parseTerms('Acme, Globex\nab\n  Initech  '), ['Acme', 'Globex', 'Initech']);
});

test('a planted banned term is found in text and in a file name, and its value is never in the report', (t) => {
  const dir = repo(t, { 'docs/note.md': 'Contact the Globex team.\n', 'acmecorp-notes.txt': 'nothing here' });
  const result = scan(dir, { terms: ['globex', 'acmecorp'] });
  assert.equal(result.ok, false);
  assert.deepEqual(result.findings.map((f) => [f.file, f.line > 0]).sort(), [['acmecorp-notes.txt', false], ['docs/note.md', true]]);
  assert.ok(!JSON.stringify(result.findings).toLowerCase().includes('globex'));
});

test('planted secrets are found; the same shapes with an obvious fake marker are allowed', (t) => {
  const dir = repo(t, {
    'bad/aws.txt': `key = ${awsKey}\n`,
    'bad/gh.js': `const t = '${ghToken}';\n`,
    'bad/pem.txt': `-----BEGIN ${'RSA '}PRIVATE KEY-----\n`,
    'bad/assign.js': `const password = '${randomish}';\n`,
    'ok/fake.js': "const password = 'FAKE-password-for-tests-1234';\nconst k = 'AKIA-EXAMPLE-NOT-REAL';\n",
    'ok/name.js': "const token = 'reqzen-test-token-value';\nconst header = { 'x-auth-token': 'connection-parameters' };\n",
  });
  const result = scan(dir, {});
  assert.deepEqual([...new Set(result.findings.map((f) => f.file))].sort(), ['bad/assign.js', 'bad/aws.txt', 'bad/gh.js', 'bad/pem.txt']);
  assert.ok(result.findings.every((f) => !JSON.stringify(f).includes(awsKey)), 'the secret is never echoed');
});

test('what looks random is told from what reads like a name', () => {
  assert.equal(looksRandom('exact-session-access-token-39'), false);
  assert.equal(looksRandom('connection-parameters'), false);
  assert.equal(looksRandom(randomish), true);
});

test('skipped places are not read: node_modules, built output, lock files and binaries', (t) => {
  const dir = repo(t, { 'node_modules/x/a.js': `k='${awsKey}'`, 'app/bundle.js': `k='${awsKey}'`, 'logo.png': awsKey, 'package-lock.json': awsKey });
  assert.equal(scan(dir, {}).scanned, 0);
});

test('the release setting: a missing banned-terms list fails the run, the file variable is honoured, and the CLI sets the exit code', (t) => {
  const dir = repo(t, { 'a.txt': 'hello world\n' });
  assert.equal(scan(dir, { requireTerms: true }).ok, false);
  const termsFile = path.join(os.tmpdir(), `rz-terms-${process.pid}.txt`);
  fs.writeFileSync(termsFile, 'secretproject\n');
  t.after(() => fs.rmSync(termsFile, { force: true }));
  assert.deepEqual(loadTerms({ REQZEN_BANNED_TERMS_FILE: termsFile, REQZEN_BANNED_TERMS: 'one-term' }), ['one-term', 'secretproject']);
  fs.writeFileSync(path.join(dir, 'b.txt'), 'the secretproject plan\n');
  const script = path.join(__dirname, '..', '..', 'build', 'hygiene.js');
  const env = { ...process.env, REQZEN_BANNED_TERMS_FILE: termsFile };
  const bad = spawnSync(process.execPath, [script, '--root', dir, '--require-terms'], { encoding: 'utf8', env });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /b\.txt:1 {2}a banned term/);
  assert.doesNotMatch(bad.stderr + bad.stdout, /secretproject/);
  fs.rmSync(path.join(dir, 'b.txt'));
  assert.equal(spawnSync(process.execPath, [script, '--root', dir, '--require-terms'], { encoding: 'utf8', env }).status, 0);
});

test('this repository passes its own hygiene check', () => {
  assert.deepEqual(scan(path.join(__dirname, '..', '..'), {}).findings, []);
});
