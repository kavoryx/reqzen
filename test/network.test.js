const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const proxyLib = require('../lib/network/proxy');
const tlsErrors = require('../lib/network/tlsErrors');
const { createCertStore } = require('../lib/network/certStore');
const { createSecretsStore } = require('../lib/secretsStore');
const { createNetworkResolver } = require('../lib/network/resolver');
const { send } = require('../lib/httpRun');
const { catalog } = require('../lib/errors/AppError');
const { startProxy } = require('./fixtures/servers/proxy');
const { makeCerts } = require('./helpers/makeCerts');

const certs = makeCerts();
const needCerts = { skip: certs ? false : 'openssl is not available' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'net-'));
const fakeSafe = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t, 'utf8').reverse(), decryptString: (b) => Buffer.from(b).reverse().toString('utf8') };
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const stop = (server) => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
const policyFor = (url, extra = {}) => ({ origin: new URL(url).origin, allowPrivate: true, ...extra });

test('proxy address parsing, bypass list and order of choice', () => {
  assert.deepEqual(proxyLib.parseProxyUrl('http://user:p%40ss@proxy.test:8080'), { protocol: 'http:', host: 'proxy.test', port: 8080, auth: { username: 'user', password: 'p@ss' } });
  assert.equal(proxyLib.parseProxyUrl('proxy.test:3128').port, 3128);
  for (const bad of ['', 'ftp://x', 'socks5://x:1', 'http://']) assert.equal(proxyLib.parseProxyUrl(bad), null, bad);
  assert.equal(proxyLib.bypassed('api.internal.test', '.internal.test'), true);
  assert.equal(proxyLib.bypassed('internal.test', '*.internal.test, other'), false);
  assert.equal(proxyLib.bypassed('x.test', '*'), true);
  assert.equal(proxyLib.bypassed('localhost', 'localhost:3000'), true);
  assert.equal(proxyLib.bypassed('a.test', ''), false);
  const system = 'PROXY sys.test:9000; DIRECT';
  assert.equal(proxyLib.chooseProxy({ url: 'https://a.test/', environmentProxy: 'http://env.test:1', systemProxy: system }).source, 'environment');
  assert.equal(proxyLib.chooseProxy({ url: 'https://a.test/', systemProxy: system }).proxy.host, 'sys.test');
  assert.equal(proxyLib.chooseProxy({ url: 'https://a.test/', systemProxy: 'DIRECT' }).source, 'none');
  assert.equal(proxyLib.chooseProxy({ url: 'https://a.test/', environmentProxy: 'http://env.test:1', noProxy: 'a.test' }).source, 'bypass');
});

test('TLS errors map to catalogue codes with a next step', () => {
  const table = { CERT_HAS_EXPIRED: 'E_TLS_EXPIRED', DEPTH_ZERO_SELF_SIGNED_CERT: 'E_TLS_SELF_SIGNED', SELF_SIGNED_CERT_IN_CHAIN: 'E_TLS_SELF_SIGNED', ERR_TLS_CERT_ALTNAME_INVALID: 'E_TLS_HOSTNAME', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'E_TLS_UNKNOWN_CA', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'E_TLS_UNKNOWN_CA', EPROTO: 'E_TLS_HANDSHAKE' };
  for (const [raw, code] of Object.entries(table)) {
    const r = tlsErrors.explain({ code: raw, message: 'x' });
    assert.equal(r.code, code); assert.ok(r.nextStep.length > 10); assert.ok(code in catalog);
  }
  assert.equal(tlsErrors.explain({ proxy: true, message: 'x' }).code, 'E_PROXY');
  assert.equal(tlsErrors.explain({ code: 'ECONNREFUSED' }), null);
  assert.equal(tlsErrors.explain(null), null);
});

test('plain HTTP goes through the proxy and the result records it', async () => {
  const origin = http.createServer((_req, res) => res.end('hello'));
  const port = await listen(origin);
  const proxy = await startProxy();
  try {
    const url = `http://127.0.0.1:${port}/a?b=1`;
    const res = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { proxy: proxyLib.parseProxyUrl(`127.0.0.1:${proxy.port}`) }) });
    assert.equal(res.body, 'hello');
    assert.deepEqual(proxy.seen.forwarded, [url]);
    assert.equal(res.via.proxy, `127.0.0.1:${proxy.port}`);
  } finally { await proxy.close(); await stop(origin); }
});

test('proxy credentials are sent; wrong ones are reported as a proxy problem', async () => {
  const origin = http.createServer((_req, res) => res.end('ok'));
  const port = await listen(origin);
  const proxy = await startProxy({ requireAuth: 'me:pw' });
  try {
    const url = `http://127.0.0.1:${port}/`;
    const good = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { proxy: proxyLib.parseProxyUrl(`http://me:pw@127.0.0.1:${proxy.port}`) }) });
    assert.equal(good.status, 200);
    const bad = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { proxy: proxyLib.parseProxyUrl(`http://me:no@127.0.0.1:${proxy.port}`) }) });
    assert.equal(bad.status, 407);
  } finally { await proxy.close(); await stop(origin); }
});

test('a proxy does not weaken destination binding or blocked addresses', async () => {
  const proxy = await startProxy();
  try {
    const p = proxyLib.parseProxyUrl(`127.0.0.1:${proxy.port}`);
    await assert.rejects(send({ method: 'GET', url: 'http://127.0.0.1:9/', headers: {}, body: null, policy: { origin: 'http://127.0.0.1:8', allowPrivate: true, proxy: p } }), /no longer matches/);
    await assert.rejects(send({ method: 'GET', url: 'http://169.254.169.254/latest', headers: {}, body: null, policy: { origin: 'http://169.254.169.254', allowPrivate: true, proxy: p } }), /blocked/);
    assert.deepEqual(proxy.seen.forwarded, []);
    assert.deepEqual(proxy.seen.connects, []);
  } finally { await proxy.close(); }
});

test('certificate store: validates, adds to (never replaces) the built-in list, skips duplicates', needCerts, () => {
  const dir = tmp(); const store = createCertStore({ file: path.join(dir, 'c.json'), secrets: createSecretsStore({ file: path.join(dir, 's.json'), safeStorage: fakeSafe }) });
  assert.throws(() => store.addCa('x', 'not a cert'), /No certificate found/);
  assert.throws(() => store.addCa('x', '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'), /could not be read/);
  assert.deepEqual(store.addCa('Test CA', certs.ca), { added: 1, skipped: 0 });
  assert.deepEqual(store.addCa('Test CA', certs.ca), { added: 0, skipped: 1 });
  assert.equal(store.listCas().length, 1);
  assert.ok(!('pem' in store.listCas()[0]));
  const opts = store.tlsOptions();
  assert.ok(opts.ca.length > 100 && opts.ca.includes(certs.ca.trim()));
});

test('HTTPS through a CONNECT tunnel: unknown CA is explained, an added CA works', needCerts, async () => {
  const server = https.createServer({ cert: certs.server.cert, key: certs.server.key }, (_req, res) => res.end('secure'));
  const port = await listen(server);
  const proxy = await startProxy();
  const dir = tmp();
  const store = createCertStore({ file: path.join(dir, 'c.json'), secrets: createSecretsStore({ file: path.join(dir, 's.json'), safeStorage: fakeSafe }) });
  const resolver = createNetworkResolver({ certStore: store });
  try {
    const url = `https://127.0.0.1:${port}/`;
    const env = { proxyUrl: `127.0.0.1:${proxy.port}` };
    const failing = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, await resolver.forRequest(env, url)) }).catch((e) => e);
    assert.ok(failing instanceof Error);
    assert.equal(failing.appCode, 'E_TLS_UNKNOWN_CA');
    assert.match(failing.message, /certificate authorit/i);
    store.addCa('Test CA', certs.ca);
    const ok = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, await resolver.forRequest(env, url)) });
    assert.equal(ok.body, 'secure');
    assert.deepEqual(proxy.seen.connects, [`127.0.0.1:${port}`, `127.0.0.1:${port}`]);
    assert.equal(ok.via.source, 'environment');
  } finally { await proxy.close(); await stop(server); }
});

test('direct HTTPS: self-signed and wrong-host certificates give specific codes; the per-environment option still works', needCerts, async () => {
  const dir = tmp();
  const store = createCertStore({ file: path.join(dir, 'c.json'), secrets: createSecretsStore({ file: path.join(dir, 's.json'), safeStorage: fakeSafe }) });
  store.addCa('Test CA', certs.ca);
  const run = async (material, extra = {}) => {
    const server = https.createServer({ cert: material.cert, key: material.key }, (_q, r) => r.end('x'));
    const port = await listen(server);
    try {
      const url = `https://127.0.0.1:${port}/`;
      return await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { tls: store.tlsOptions(), ...extra }) });
    } catch (e) { return e; } finally { await stop(server); }
  };
  assert.equal((await run(certs.self)).appCode, 'E_TLS_SELF_SIGNED');
  assert.equal((await run(certs.wronghost)).appCode, 'E_TLS_HOSTNAME');
  const accepted = await run(certs.self, { allowInvalidCertificate: true });
  assert.deepEqual(accepted.warnings, ['invalid-certificate-accepted']);
});

test('mutual TLS: the client certificate is required and its key lives in the secrets store', needCerts, async () => {
  const server = https.createServer({ cert: certs.server.cert, key: certs.server.key, ca: certs.ca, requestCert: true, rejectUnauthorized: true }, (req, res) => res.end(`hello ${req.socket.getPeerCertificate().subject.CN}`));
  const port = await listen(server);
  const dir = tmp();
  const secrets = createSecretsStore({ file: path.join(dir, 's.json'), safeStorage: fakeSafe });
  const store = createCertStore({ file: path.join(dir, 'c.json'), secrets });
  store.addCa('Test CA', certs.ca);
  try {
    const url = `https://127.0.0.1:${port}/`;
    const without = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { tls: store.tlsOptions() }) }).catch((e) => e);
    assert.ok(without instanceof Error, 'no client certificate must fail');
    const added = store.addClientCertificate({ name: 'dev', certPem: certs.client.cert, keyPem: certs.client.key });
    const marker = certs.client.key.split('\n')[1];
    const leaked = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).filter((f) => fs.readFileSync(path.join(dir, f), 'latin1').includes(marker));
    assert.deepEqual(leaked, []);
    const res = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url, { tls: store.tlsOptions(added.id) }) });
    assert.equal(res.body, 'hello client');
    store.removeClientCertificate(added.id);
    assert.throws(() => store.tlsOptions(added.id), /no longer exists/);
    assert.equal(secrets.get(`clientCert:${added.id}:key`), '');
  } finally { await stop(server); }
});

test('without options the direct send path is unchanged (no proxy, no extra TLS options)', async () => {
  const origin = http.createServer((_req, res) => res.end('plain'));
  const port = await listen(origin);
  try {
    const url = `http://127.0.0.1:${port}/`;
    const res = await send({ method: 'GET', url, headers: {}, body: null, policy: policyFor(url) });
    assert.equal(res.body, 'plain');
    assert.equal('via' in res, false);
  } finally { await stop(origin); }
});

test('environment options: proxy address checked, kept only when stated, cleared by an empty string', () => {
  const environments = require('../lib/environments');
  const base = { name: 'Dev', baseUrl: 'https://dev.example.test' };
  const ok = environments.validate({ ...base, proxyUrl: 'proxy.test:3128', noProxy: '.internal.test', clientCertificateId: 'abc' }, []);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.value.proxyUrl, 'proxy.test:3128');
  assert.ok(environments.validate({ ...base, proxyUrl: 'socks5://x:1' }, []).problems.length > 0);
  assert.equal('proxyUrl' in environments.validate(base, []).value, false);
  assert.equal(environments.validate({ ...base, proxyUrl: '' }, []).value.proxyUrl, '');
});
