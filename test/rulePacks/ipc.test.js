'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { createFlags } = require('../../lib/flags');
const { micronaut, signed, tmp } = require('./helpers');

function boot(t, { flag = true, fetchFn } = {}) {
  const dir = tmp(t);
  const handlers = {};
  const original = Module._load;
  Module._load = function (request, ...args) { return request === 'electron' ? { ipcMain: { handle: (n, h) => { handlers[n] = h; } } } : original.call(this, request, ...args); };
  const ctx = { flags: createFlags({ build: 'release', overrides: { rulepacks: flag } }), rulePacksDir: path.join(dir, 'rule-packs'), rulePackFetch: fetchFn };
  try { require('../../lib/ipc/rulepacks')(ctx); } finally { Module._load = original; }
  return { call: (name, input) => handlers[name]({}, input), ctx, dir };
}
const text = (p) => JSON.stringify(p);

test('everything refuses while the flag is off, and no presets are offered', async (t) => {
  const { call, ctx } = boot(t, { flag: false });
  assert.deepEqual(await call('rulepacks:status'), { enabled: false });
  for (const name of ['list', 'inspect', 'install', 'uninstall', 'test', 'testFolder', 'trust', 'untrust', 'registryIndex', 'registryFetch']) assert.equal((await call(`rulepacks:${name}`, { text: '{}', confirmed: true, id: 'x', folder: '/', url: 'https://example.com/x', sha256: 'a' })).ok, false, name);
  assert.deepEqual(ctx.rulePackPresets(), { http: [], graphql: [] });
});

test('inspect, install, test, load as a preset, uninstall: the whole journey', async (t) => {
  const { call, ctx } = boot(t);
  const info = await call('rulepacks:inspect', { text: text(micronaut()) });
  assert.equal(info.ok, true);
  assert.equal((await call('rulepacks:list')).packs.length, 0, 'inspect installs nothing');
  assert.equal((await call('rulepacks:install', { text: text(micronaut()), confirmed: false })).ok, false);
  assert.equal((await call('rulepacks:install', { text: text(micronaut()), confirmed: true })).ok, false, 'unsigned needs the accept');
  assert.equal((await call('rulepacks:install', { text: text(micronaut()), confirmed: true, acceptUnverified: true })).ok, true);
  const listed = await call('rulepacks:list');
  assert.equal(listed.packs[0].id, 'micronaut-java');
  assert.equal(listed.packs[0].provenance.status, 'unsigned');
  const tests = await call('rulepacks:test', { id: 'micronaut-java' });
  assert.deepEqual([tests.passed, tests.failed], [2, 0]);
  assert.equal(ctx.rulePackPresets().http[0].id, 'pack:micronaut-java:0');
  assert.equal((await call('rulepacks:uninstall', { id: 'micronaut-java' })).ok, true);
  assert.equal((await call('rulepacks:uninstall', { id: 'micronaut-java' })).ok, false);
  assert.deepEqual(ctx.rulePackPresets(), { http: [], graphql: [] });
});

test('a tampered pack cannot be installed through the IPC either; a trusted key installs without the accept', async (t) => {
  const { call } = boot(t);
  const { pack } = signed();
  const fingerprint = (await call('rulepacks:inspect', { text: text(pack) })).provenance.fingerprint;
  pack.rules[0].classMarkers.push('X');
  assert.equal((await call('rulepacks:install', { text: text(pack), confirmed: true, acceptUnverified: true })).ok, false);
  const good = signed().pack;
  const fp = (await call('rulepacks:inspect', { text: text(good) })).provenance.fingerprint;
  assert.equal((await call('rulepacks:trust', { fingerprint: fp, label: 'Example' })).ok, true);
  assert.equal((await call('rulepacks:install', { text: text(good), confirmed: true })).ok, true);
  assert.equal((await call('rulepacks:list')).packs[0].provenance.status, 'verified');
  assert.ok(fingerprint);
});

test('"test on a folder" only takes a folder that exists', async (t) => {
  const { call, dir } = boot(t);
  await call('rulepacks:install', { text: text(micronaut()), confirmed: true, acceptUnverified: true });
  assert.equal((await call('rulepacks:testFolder', { id: 'micronaut-java', folder: path.join(dir, 'nope') })).ok, false);
  const file = path.join(dir, 'a.txt'); fs.writeFileSync(file, 'x');
  assert.equal((await call('rulepacks:testFolder', { id: 'micronaut-java', folder: file })).ok, false, 'a file is not a folder');
  const r = await call('rulepacks:testFolder', { id: 'micronaut-java', folder: dir });
  assert.deepEqual([r.ok, r.operationCount], [true, 0]);
});

test('the registry is opened only on request, through the checked fetch, and a pack is verified against its pinned hash', async (t) => {
  const body = text(micronaut());
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); const payload = url.endsWith('index.json') ? JSON.stringify({ v: 1, packs: [{ id: 'micronaut-java', version: '1.0.0', name: 'Micronaut (Java)', author: 'A', description: '', url: 'https://example.com/micronaut.json', sha256: sha }] }) : body; return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(payload) }; };
  const { call } = boot(t, { fetchFn });
  assert.deepEqual(urls, [], 'nothing is fetched at start-up');
  assert.equal((await call('rulepacks:registryIndex', { url: 'http://example.com/index.json' })).ok, false);
  const index = await call('rulepacks:registryIndex', { url: 'https://example.com/index.json' });
  assert.equal(index.packs.length, 1);
  assert.equal((await call('rulepacks:registryFetch', { url: index.packs[0].url, sha256: index.packs[0].sha256 })).text, body);
  assert.equal((await call('rulepacks:registryFetch', { url: index.packs[0].url, sha256: 'f'.repeat(64) })).ok, false);
  assert.deepEqual(urls, ['https://example.com/index.json', 'https://example.com/micronaut.json', 'https://example.com/micronaut.json']);
});
