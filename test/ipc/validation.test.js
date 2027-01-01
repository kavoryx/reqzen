const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { s, validatePayload, installValidation, InvalidPayload } = require('../../lib/ipc/validate');
const schemas = require('../../lib/ipc/schemas');

const dir = path.join(__dirname, '../../lib/ipc');
const channels = fs.readdirSync(dir).filter((n) => n.endsWith('.js') && !['index.js', 'validate.js'].includes(n))
  .flatMap((n) => [...fs.readFileSync(path.join(dir, n), 'utf8').matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]));

test('every registered channel has a schema, and every schema belongs to a channel', () => {
  assert.equal(channels.length, 210);
  assert.deepEqual([...channels].sort(), Object.keys(schemas).sort());
});

test('a channel without a schema fails at registration', () => {
  const ipc = { handle() {} };
  installValidation(ipc, {});
  assert.throws(() => ipc.handle('new:channel', () => {}), /no schema/);
});

test('guard: valid calls reach the handler; invalid ones throw E_INVALID_PAYLOAD without echoing the payload', async () => {
  const registered = {};
  const ipc = { handle: (c, f) => { registered[c] = f; } };
  installValidation(ipc, { 'x:y': s.object({ id: s.id() }) });
  let seen;
  ipc.handle('x:y', (_e, p) => { seen = p; return 'ok'; });
  assert.equal(registered['x:y']({}, { id: 'a' }), 'ok');
  assert.deepEqual(seen, { id: 'a' });
  for (const bad of [undefined, null, {}, { id: 5 }, { id: 'a', extra: 1 }, { id: '' }, 'text', ['a']]) {
    try { registered['x:y']({}, bad); assert.fail('should throw'); } catch (error) {
      assert.ok(error instanceof InvalidPayload);
      assert.equal(error.code, 'E_INVALID_PAYLOAD');
      assert.equal(error.channel, 'x:y');
      assert.ok(!JSON.stringify(error).includes('secret'));
    }
  }
  const secretPayload = { id: 'a', secret: 'do-not-echo-123' };
  try { registered['x:y']({}, secretPayload); } catch (error) { assert.ok(!error.message.includes('do-not-echo') && !error.issues.join(' ').includes('do-not-echo')); }
  assert.throws(() => registered['x:y']({}, { id: 'a' }, { id: 'b' }), InvalidPayload);
});

test('channels without a payload reject one', () => {
  for (const [channel, schema] of Object.entries(schemas)) {
    if (schema.kind !== 'none') continue;
    assert.deepEqual(validatePayload(schema, undefined), [], channel);
    assert.ok(validatePayload(schema, { a: 1 }).length > 0, channel);
  }
});

test('id channels: valid, missing, wrong type, oversize', () => {
  for (const channel of ['history:get', 'history:delete', 'env:delete', 'variables:delete', 'customRequests:delete']) {
    assert.deepEqual(validatePayload(schemas[channel], 'abc'), []);
    assert.ok(validatePayload(schemas[channel], undefined).length);
    assert.ok(validatePayload(schemas[channel], 5).length);
    assert.ok(validatePayload(schemas[channel], 'x'.repeat(301)).length);
  }
});

const validRun = { method: 'GET', url: 'https://example.test/a', headers: { A: 'b' }, body: { mode: 'none' }, environmentId: 'e', confirmWrite: false, noAuth: true, operation: { operationId: 'o' } };
test('request:run: valid, missing, wrong type, unknown key, oversize', () => {
  const sch = schemas['request:run'];
  assert.deepEqual(validatePayload(sch, validRun), []);
  assert.ok(validatePayload(sch, { ...validRun, url: undefined }).length);
  assert.ok(validatePayload(sch, { ...validRun, method: 5 }).length);
  assert.ok(validatePayload(sch, { ...validRun, confirmRequired: false }).length, 'internal field must not be accepted');
  assert.ok(validatePayload(sch, { ...validRun, url: 'x'.repeat(9000) }).length);
  assert.ok(validatePayload(sch, { ...validRun, body: 'x'.repeat(17 * 1024 * 1024) }).length);
});

test('github:scan and deleteClone and find:run', () => {
  const scan = schemas['github:scan'];
  assert.deepEqual(validatePayload(scan, { mode: 'folder', sources: [{ repo: '/a', service: 'x' }], refresh: false }), []);
  assert.ok(validatePayload(scan, { mode: 'shell', sources: [] }).length);
  assert.ok(validatePayload(scan, { sources: [{ repo: 1 }] }).length);
  assert.ok(validatePayload(scan, { sources: [], evil: true }).length);
  // The project preview lets a part (REST or GraphQL) be left out of a scan: the list travels with each source.
  assert.deepEqual(validatePayload(scan, { mode: 'folder', sources: [{ repo: '/a', service: 'x', exclude: [] }, { repo: '/b', service: 'y', exclude: ['graphql'] }, { repo: '/c', service: 'z', exclude: ['rest', 'graphql'] }], splitProjects: false, generateDocs: true, refresh: false }), []);
  assert.ok(validatePayload(scan, { sources: [{ repo: '/a', exclude: ['soap'] }] }).length);
  assert.ok(validatePayload(scan, { sources: [{ repo: '/a', exclude: 'rest' }] }).length);
  assert.ok(validatePayload(scan, { sources: [{ repo: '/a', exclude: ['rest', 'graphql', 'rest'] }] }).length);
  assert.ok(validatePayload(scan, undefined).length);
  assert.deepEqual(validatePayload(schemas['github:deleteClone'], { path: '/x' }), []);
  assert.ok(validatePayload(schemas['github:deleteClone'], { path: 5 }).length);
  assert.deepEqual(validatePayload(schemas['find:run'], { text: 'a', findNext: true }), []);
  assert.ok(validatePayload(schemas['find:run'], { text: 5 }).length);
  assert.ok(validatePayload(schemas['find:run'], { text: 'a', other: 1 }).length);
});

test('fuzz: random JSON never crashes the validator or lets a malformed run through', () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const value = (d = 0) => {
    const r = rand();
    if (d > 3 || r < 0.2) return [null, true, 1, -1.5, 'a', 'x'.repeat(Math.floor(rand() * 400)), ''][Math.floor(rand() * 7)];
    if (r < 0.5) return Array.from({ length: Math.floor(rand() * 4) }, () => value(d + 1));
    return Object.fromEntries(Array.from({ length: Math.floor(rand() * 5) }, () => [['method', 'url', 'headers', 'body', 'token', 'x', '__proto__', 'operation'][Math.floor(rand() * 8)], value(d + 1)]));
  };
  for (let i = 0; i < 2000; i += 1) {
    const input = value();
    const issues = validatePayload(schemas['request:run'], input);
    const ok = issues.length === 0;
    const plain = input && typeof input === 'object' && !Array.isArray(input);
    if (ok) {
      assert.ok(plain && typeof input.method === 'string' && typeof input.url === 'string', JSON.stringify(input).slice(0, 100));
      assert.ok(Object.keys(input).every((k) => ['method', 'url', 'headers', 'body', 'environmentId', 'environmentName', 'confirmEnvironment', 'confirmWrite', 'acceptIncomplete', 'token', 'noAuth', 'operation', 'confirmInsecure', 'draft'].includes(k)));
    }
  }
});

test('cyclic payloads are rejected, not crashed on', () => {
  const a = {}; a.self = a;
  assert.ok(validatePayload(schemas['snapshot:compare'], a).length > 0);
});
