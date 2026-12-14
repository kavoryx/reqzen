'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { setup } = require('./helpers');
const { normalize, checkAccess, createProfileStore } = require('../../lib/mcp/profiles');
const { buildSnippet } = require('../../lib/mcp/snippet');

test('audit chain verifies, and each entry holds the hash of the one before', async () => {
  const s = setup();
  try {
    const x = s.open({});
    await s.gateway.call(x.secret, 'list_environments', {});
    await s.gateway.call(x.secret, 'search_catalog', { query: 'orders' });
    const v = s.audit.verify();
    assert.equal(v.ok, true);
    assert.ok(v.entries >= 3, 'session opened plus two calls');
    const lines = fs.readFileSync(`${s.dir}/audit.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    for (let i = 1; i < lines.length; i += 1) assert.equal(lines[i].prev, lines[i - 1].hash);
  } finally { s.done(); }
});

test('audit tampering is found: an edited entry, a removed line and a reordered pair all break the chain', async () => {
  const s = setup();
  try {
    const x = s.open({});
    for (let i = 0; i < 4; i += 1) await s.gateway.call(x.secret, 'list_environments', {});
    const file = `${s.dir}/audit.jsonl`;
    const original = fs.readFileSync(file, 'utf8');
    const lines = original.trim().split('\n');

    fs.writeFileSync(file, lines.map((l, i) => (i === 2 ? l.replace('"tool"', '"tool2"') : l)).join('\n') + '\n');
    assert.equal(s.audit.verify().ok, false);
    assert.equal(s.audit.verify().brokenAt, 3);

    fs.writeFileSync(file, lines.filter((_, i) => i !== 2).join('\n') + '\n');
    assert.equal(s.audit.verify().ok, false);

    const swapped = [...lines]; [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
    fs.writeFileSync(file, swapped.join('\n') + '\n');
    assert.equal(s.audit.verify().ok, false);

    fs.writeFileSync(file, original + 'not json\n');
    assert.equal(s.audit.verify().ok, false);

    fs.writeFileSync(file, original);
    assert.equal(s.audit.verify().ok, true);
  } finally { s.done(); }
});

test('the audit log is complete: sessions, every tool call (also refused ones), queued and decided actions', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    await s.gateway.call(x.secret, 'search_catalog', { query: 'items' });
    await s.gateway.call(x.secret, 'invoke', { operationId: 'nope', environmentId: 'env-dev' });
    const q = await s.gateway.call(x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'a', price: 1 }, environmentId: 'env-dev' });
    await s.approvals.approve(q.actionId, { digest: q.digest });
    s.gateway.closeSession(x.sessionId);
    const seen = s.audit.read(100).reverse().map((e) => `${e.type}:${e.event || e.tool}:${e.outcome || ''}`);
    assert.deepEqual(seen, ['session:opened:', 'tool:search_catalog:ok', 'tool:invoke:refused', 'action:queued:', 'tool:invoke:ok', 'action:approved:', 'action:done:', 'session:closed:']);
  } finally { s.done(); }
});

test('secrets never reach the audit log: tokens in arguments are redacted, and no response body is stored', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    await s.gateway.call(x.secret, 'plan_request', { operationId: 'shop.items.create', inputs: { name: 'Bearer abcdefghijklmnop1234567890', price: 1 }, environmentId: 'env-dev' });
    const text = fs.readFileSync(`${s.dir}/audit.jsonl`, 'utf8');
    assert.doesNotMatch(text, /abcdefghijklmnop1234567890/);
    assert.doesNotMatch(text, new RegExp(x.secret));
  } finally { s.done(); }
});

test('export gives the log with its verification result; an empty or missing log verifies as empty', () => {
  const s = setup();
  try {
    assert.deepEqual(s.audit.verify(), { ok: true, entries: 0, warnings: [] });
    s.audit.append({ type: 'x' });
    const out = s.audit.export();
    assert.equal(out.verification.ok, true);
    assert.equal(out.text.trim().split('\n').length, 1);
  } finally { s.done(); }
});

test('a long gap is reported as a warning, not as tampering', () => {
  const clock = { t: 1_000_000_000_000 };
  const s = setup({ clock });
  try {
    s.audit.append({ type: 'a' });
    clock.t += 3 * 24 * 60 * 60 * 1000;
    s.audit.append({ type: 'b' });
    const v = s.audit.verify();
    assert.equal(v.ok, true);
    assert.equal(v.warnings.length, 1);
  } finally { s.done(); }
});

test('a failing audit write refuses the action instead of acting unlogged', async () => {
  const s = setup();
  try {
    const x = s.open({});
    const original = s.audit.append;
    s.audit.append = (event) => (event.type === 'tool' ? { ok: false, problem: 'disk full' } : original.call(s.audit, event));
    const r = await s.gateway.call(x.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-dev' });
    assert.equal(r.code, 'E_AUDIT');
    assert.equal(s.approvals.pendingCount(), 0);
  } finally { s.done(); }
});

test('profiles: unknown fields are dropped, bad values fall back to safe defaults, limits are clamped', () => {
  const now = 1_000_000_000_000;
  const p = normalize({ name: '  A  ', scopes: { x: 'admin', y: 'write' }, environments: ['a', 'a', 5, ''], maxSteps: 9999, ratePerMin: -3, expiresAt: now + 10 ** 15, evil: 1 }, { now });
  assert.equal(p.name, 'A');
  assert.deepEqual(p.scopes, { y: 'write' });
  assert.deepEqual(p.environments, ['a']);
  assert.equal(p.maxSteps, 50);
  assert.equal(p.ratePerMin, 1, 'a value below the minimum is raised to it');
  assert.equal(normalize({ ratePerMin: 'fast' }, { now }).ratePerMin, 60, 'a value that is not a number falls back to the default');
  assert.ok(p.expiresAt <= now + 30 * 24 * 60 * 60 * 1000);
  assert.equal('evil' in p, false);
  assert.deepEqual(normalize(null, { now }).scopes, { '*': 'read' });
  assert.equal(checkAccess(normalize({ scopes: { s: 'read' } }, { now }), { serviceId: 's', write: true }, { environmentId: 'e', enabled: true }, now).code, 'E_SCOPE');
});

test('profile store keeps profiles through the storage layer, caps the count, and removes', () => {
  const s = setup();
  try {
    const a = s.store.save({ name: 'One' });
    assert.equal(s.store.list().length, 1);
    assert.equal(s.store.get(a.profile.id).name, 'One');
    for (let i = 0; i < 24; i += 1) s.store.save({ name: `P${i}` });
    assert.equal(s.store.save({ name: 'too many' }).ok, false);
    assert.equal(s.store.remove(a.profile.id), true);
    assert.equal(s.store.remove(a.profile.id), false);
    assert.equal(createProfileStore({ file: '' }).list().length, 0);
  } finally { s.done(); }
});

test('the assistant snippet carries the loopback address and the secret, and warns about it', () => {
  const out = buildSnippet({ url: 'http://127.0.0.1:5555/mcp', secret: 'S'.repeat(30), scriptPath: '/app/scripts/reqzen-mcp.js' });
  const config = JSON.parse(out.json);
  assert.equal(config.mcpServers.reqzen.env.REQZEN_MCP_URL, 'http://127.0.0.1:5555/mcp');
  assert.equal(config.mcpServers.reqzen.args[0], '/app/scripts/reqzen-mcp.js');
  assert.match(out.warning, /secret/i);
});
