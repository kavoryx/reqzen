'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const reg = require('../../lib/rulePacks/registry');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const entry = (over = {}) => ({ id: 'micronaut-java', version: '1.0.0', name: 'Micronaut', author: 'A', description: 'd', url: 'https://example.com/p.json', sha256: sha('x'), ...over });
const answer = (body, { status = 200 } = {}) => async () => ({ ok: status >= 200 && status < 300, status, arrayBuffer: async () => Buffer.from(body) });

test('only https is used, or http to this computer; credentials in the address are refused', () => {
  for (const ok of ['https://example.com/x.json', 'http://127.0.0.1:8080/x', 'http://localhost/x', 'http://[::1]:9/x']) assert.equal(reg.allowedUrl(ok).ok, true, ok);
  for (const bad of ['http://example.com/x', 'ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com/x', 'not a url', '', 'http://127.0.0.1.evil.com/x']) assert.equal(reg.allowedUrl(bad).ok, false, bad);
});

test('an index lists well-formed packs and counts what it skipped; relative addresses are resolved against the index', () => {
  const index = { v: 1, packs: [entry(), entry({ id: 'BAD ID' }), entry({ sha256: 'abc' }), entry({ version: '1' }), entry({ url: 'http://example.com/p.json' }), entry({ id: 'rel', url: 'packs/rel.json' }), null, 'x'] };
  const r = reg.parseIndex(JSON.stringify(index), 'https://example.com/registry/index.json');
  assert.equal(r.ok, true);
  assert.deepEqual(r.packs.map((p) => p.id), ['micronaut-java', 'rel']);
  assert.equal(r.packs[1].url, 'https://example.com/registry/packs/rel.json');
  assert.equal(r.skipped, 6);
  for (const bad of ['{nope', '{"v":2,"packs":[]}', '{"v":1}', '[]', 'null']) assert.equal(reg.parseIndex(bad).ok, false, bad);
  assert.equal(reg.parseIndex({ v: 1, packs: [] }).packs.length, 0);
});

test('a downloaded pack must match the hash the registry pinned', async () => {
  const body = '{"manifest":{}}';
  assert.deepEqual(await reg.fetchPack('https://example.com/p.json', sha(body), { fetchFn: answer(body) }), { ok: true, text: body });
  const wrong = await reg.fetchPack('https://example.com/p.json', sha('something else'), { fetchFn: answer(body) });
  assert.equal(wrong.ok, false);
  assert.match(wrong.problems[0], /does not match the hash/);
  assert.equal((await reg.fetchPack('https://example.com/p.json', sha(body).toUpperCase(), { fetchFn: answer(body) })).ok, true, 'hash case does not matter');
});

test('fetching refuses bad addresses before any request, and handles errors, size and timeouts quietly', async () => {
  let calls = 0;
  const spy = async () => { calls += 1; return answer('x')(); };
  assert.equal((await reg.fetchText('http://example.com/x', { fetchFn: spy })).ok, false);
  assert.equal(calls, 0, 'no request was made');
  assert.match((await reg.fetchText('https://example.com/x', { fetchFn: answer('x', { status: 404 }) })).problems[0], /404/);
  assert.match((await reg.fetchText('https://example.com/x', { fetchFn: answer('x'.repeat(2000)), maxBytes: 100 })).problems[0], /larger than allowed/);
  assert.match((await reg.fetchText('https://example.com/x', { fetchFn: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } })).problems[0], /did not answer in time/);
  assert.match((await reg.fetchText('https://example.com/x', { fetchFn: async () => { throw new Error('ECONNREFUSED'); } })).problems[0], /could not be reached/);
  let options = null;
  await reg.fetchText('https://example.com/x', { fetchFn: async (url, o) => { options = o; return answer('x')(); } });
  assert.equal(options.redirect, 'error', 'a redirect to somewhere else is not followed');
});
