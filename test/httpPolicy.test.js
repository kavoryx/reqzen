// Plain-HTTP policy (decision D1): plain HTTP is allowed to any host for developer testing, credentials over it need a
// confirmation unless the environment trusts plain HTTP, and invalid certificates are accepted only per environment.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const { checkRun } = require('../lib/runPolicy');
const tokenFetch = require('../lib/tokenFetch');
const environments = require('../lib/environments');
const { send } = require('../lib/httpRun');

const HOSTS = {
  loopback: 'http://127.0.0.1:3000',
  localhostName: 'http://localhost:3000',
  private: 'http://192.168.1.10:8080',
  publicHost: 'http://api.example.test',
};

const envFor = (baseUrl, extra = {}) => ({
  environmentId: 'e1', name: 'Env', enabled: true, production: false, baseUrl, ...extra,
});
const runFor = (baseUrl, over = {}) => ({
  method: 'GET', url: `${baseUrl}/items`, headers: {}, body: null, environmentId: 'e1', environmentName: 'Env',
  confirmEnvironment: 'Env', token: 'fake-token-value', ...over,
});

test('plain HTTP to loopback, private and public hosts is allowed once credentials are confirmed', () => {
  for (const [label, base] of Object.entries(HOSTS)) {
    const snapshot = { environments: [envFor(base)] };
    const result = checkRun(snapshot, runFor(base, { confirmInsecure: true }), { schemaComplete: true });
    assert.deepEqual(result.problems, [], `${label} should be allowed`);
  }
});

test('plain HTTP with credentials asks for confirmation unless the environment trusts plain HTTP', () => {
  for (const [label, base] of Object.entries(HOSTS)) {
    const asks = checkRun({ environments: [envFor(base)] }, runFor(base), { schemaComplete: true });
    assert.ok(asks.problems.includes('Confirm sending credentials or sensitive data over unencrypted HTTP.'), `${label} asks`);
    const trusted = checkRun({ environments: [envFor(base, { trustPlainHttp: true })] }, runFor(base), { schemaComplete: true });
    assert.deepEqual(trusted.problems, [], `${label} trusted`);
  }
});

test('plain HTTP without credentials needs no insecure confirmation', () => {
  for (const base of Object.values(HOSTS)) {
    const result = checkRun({ environments: [envFor(base)] }, runFor(base, { noAuth: true, token: '' }), { schemaComplete: true });
    assert.deepEqual(result.problems, []);
  }
});

test('trusting plain HTTP never relaxes the destination binding or other checks', () => {
  const base = HOSTS.publicHost;
  const snapshot = { environments: [envFor(base, { trustPlainHttp: true })] };
  const other = checkRun(snapshot, runFor(base, { url: 'http://other.example.test/items' }), { schemaComplete: true });
  assert.ok(other.problems.some((p) => p.startsWith('The request must use the selected environment origin')));
  const withUser = checkRun(snapshot, runFor(base, { url: 'http://user:pw@api.example.test/items' }), { schemaComplete: true });
  assert.ok(withUser.problems.includes('Addresses with a user name or password are refused.'));
});

test('token requests over plain HTTP follow the same confirmation rule', () => {
  const run = (url, over = {}) => ({ url, method: 'POST', confirmWrite: true, auth: 'bearer', bearer: 'fake-bearer', headers: {}, body: null, ...over });
  for (const base of Object.values(HOSTS)) {
    const url = `${base}/token`;
    const env = envFor(base);
    const asks = tokenFetch.checkTokenRun(run(url), {}, env);
    assert.ok(asks.includes('Confirm sending authentication over unencrypted HTTP.'));
    assert.deepEqual(tokenFetch.checkTokenRun(run(url, { confirmInsecure: true }), {}, env), []);
    assert.deepEqual(tokenFetch.checkTokenRun(run(url), {}, envFor(base, { trustPlainHttp: true })), []);
  }
});

test('environment options are kept only when stated, so edits that omit them leave saved values alone', () => {
  const taken = [];
  const plain = environments.validate({ name: 'Lab', baseUrl: 'http://lab.example.test' }, taken);
  assert.deepEqual(plain.problems, []);
  assert.ok(!('trustPlainHttp' in plain.value) && !('allowInvalidCertificate' in plain.value));
  const set = environments.validate({ name: 'Lab', baseUrl: 'https://lab.example.test', trustPlainHttp: true, allowInvalidCertificate: false }, taken);
  assert.equal(set.value.trustPlainHttp, true);
  assert.equal(set.value.allowInvalidCertificate, false);
  const ignored = environments.validate({ name: 'Lab', baseUrl: 'https://lab.example.test', trustPlainHttp: 'yes' }, taken);
  assert.ok(!('trustPlainHttp' in ignored.value));
  // env:save merges as { ...saved, ...value }
  const saved = { id: 'yours:1', ...set.value };
  assert.equal({ ...saved, ...plain.value }.trustPlainHttp, true);
  assert.equal({ ...saved, ...{ trustPlainHttp: false } }.trustPlainHttp, false);
});

test('merged environments expose the options only when they are on', () => {
  const merged = environments.mergeEnvironments([], [
    { id: 'yours:1', name: 'A', baseUrl: 'http://a.example.test', trustPlainHttp: true, allowInvalidCertificate: true },
    { id: 'yours:2', name: 'B', baseUrl: 'http://b.example.test' },
  ], {});
  assert.equal(merged[0].trustPlainHttp, true);
  assert.equal(merged[0].allowInvalidCertificate, true);
  assert.ok(!('trustPlainHttp' in merged[1]) && !('allowInvalidCertificate' in merged[1]));
});

test('blocked address classes stay blocked over plain HTTP and HTTPS', async () => {
  for (const url of ['http://169.254.169.254/latest', 'https://169.254.169.254/latest', 'http://0.0.0.0/x', 'http://224.0.0.1/x']) {
    const origin = new URL(url).origin;
    await assert.rejects(send({ method: 'GET', url, headers: {}, body: null, policy: { origin, allowPrivate: true, allowInvalidCertificate: true } }), /blocked/);
  }
});

function selfSignedCertificate(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-tls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'),
      '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  } catch {
    return null;
  }
  return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
}

test('an invalid certificate is rejected by default and accepted only when the environment option is on', async (t) => {
  const pair = selfSignedCertificate(t);
  if (!pair) { t.skip('openssl is not available to create a test certificate'); return; }
  const server = https.createServer(pair, (_req, res) => res.end('secure ok'));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `https://127.0.0.1:${server.address().port}`;
  const call = (policy) => send({ method: 'GET', url: `${origin}/`, headers: {}, body: null, policy });

  await assert.rejects(call({ origin, allowPrivate: true }), (error) => /self.signed|certificate|unable to verify/i.test(`${error.code} ${error.message}`));
  await assert.rejects(call({ origin, allowPrivate: true, allowInvalidCertificate: false }), (error) => /self.signed|certificate|unable to verify/i.test(`${error.code} ${error.message}`));
  const accepted = await call({ origin, allowPrivate: true, allowInvalidCertificate: true });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body, 'secure ok');
  assert.deepEqual(accepted.warnings, ['invalid-certificate-accepted']);
});

test('the invalid-certificate option does not add a warning to plain HTTP responses', async (t) => {
  const http = require('http');
  const server = http.createServer((_req, res) => res.end('plain ok'));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const result = await send({ method: 'GET', url: `${origin}/`, headers: {}, body: null, policy: { origin, allowPrivate: true, allowInvalidCertificate: true } });
  assert.equal(result.status, 200);
  assert.ok(!('warnings' in result));
});

test('S66: Basic, Digest, API key and signing credentials over plain HTTP also ask for confirmation', () => {
  for (const [label, base] of Object.entries(HOSTS)) {
    for (const signing of [{ type: 'basic' }, { type: 'digest' }, { type: 'apikey' }, { type: 'sigv4' }]) {
      const over = { signing, noAuth: true, token: '' };
      const asks = checkRun({ environments: [envFor(base)] }, runFor(base, over), { schemaComplete: true });
      assert.ok(asks.problems.includes('Confirm sending credentials or sensitive data over unencrypted HTTP.'), `${label} ${signing.type} asks`);
      const ok = checkRun({ environments: [envFor(base)] }, runFor(base, { ...over, confirmInsecure: true }), { schemaComplete: true });
      assert.deepEqual(ok.problems, [], `${label} ${signing.type} allowed once confirmed`);
    }
  }
});
