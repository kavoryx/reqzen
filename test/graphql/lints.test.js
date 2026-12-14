const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { GRAPHQL_PRESETS, validate } = require('../../lib/graphql/rules');
const { parseSdl, mergeSdl } = require('../../lib/graphql/sdl');
const { scanResolvers } = require('../../lib/graphql/resolvers');
const { mergeGraphql } = require('../../lib/graphql/merge');
const { lintOperations, attachLints } = require('../../lib/graphql/lints');

const root = path.join(__dirname, '..', 'fixtures', 'graphql');
const rules = validate(GRAPHQL_PRESETS['graphql-dgs']).value;
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const read = (dir) => walk(path.join(root, dir)).map((f) => ({ path: path.relative(root, f), text: fs.readFileSync(f, 'utf8') }));
const fixture = () => {
  const sdl = mergeSdl(read('schema').filter((f) => /query|types|inputs/.test(f.path)).map((f) => parseSdl(f.text, { file: f.path })));
  const merged = mergeGraphql({ sdl, resolvers: scanResolvers(read('src').filter((f) => !/src\/test\//.test(f.path)), rules.resolvers), rules });
  return { merged, lints: lintOperations(merged.operations, { sdlDiagnostics: sdl.diagnostics }) };
};
const ids = (lints, id) => lints.filter((l) => l.id === id);

test('fixture report lists the expected lints', () => {
  const { lints } = fixture();
  assert.deepEqual(ids(lints, 'schema-optional-code-required').map((l) => l.operation), ['query.itemsByCategory']);
  assert.deepEqual(ids(lints, 'resolver-without-permission').map((l) => l.operation), ['query.searchItems']);
  assert.deepEqual(ids(lints, 'dynamic-permission').map((l) => l.operation), ['query.dynamicReport']);
  assert.deepEqual(ids(lints, 'internal-query-exposed').map((l) => l.operation), ['query.auditExport']);
  assert.deepEqual(ids(lints, 'nested-permission-stricter').map((l) => l.operation), ['query.orders', 'query.orders']);
  assert.deepEqual(ids(lints, 'schema-required-code-nullable'), []);
  assert.deepEqual(ids(lints, 'duplicate-field'), []);
});

test('every lint has an id, severity, message, file and line', () => {
  for (const l of fixture().lints) {
    assert.ok(l.id && ['info', 'warning'].includes(l.severity) && l.message, JSON.stringify(l));
    assert.ok(l.file, JSON.stringify(l));
    assert.ok(l.line > 0, JSON.stringify(l));
  }
});

test('nested lint names the stricter permission and points at the fetcher', () => {
  const l = ids(fixture().lints, 'nested-permission-stricter').find((x) => /customer/.test(x.message));
  assert.match(l.message, /content\.customer needs customer:read/);
  assert.match(l.file, /OrderFetchers\.java$/);
});

test('non-triggers: matching nullability, permission present, nested permission already required', () => {
  const op = (extra) => ({ operationId: 'query.x', arguments: [{ name: 'a', required: true }], permissions: ['p:read'], dynamicPermission: false, nestedFieldPermissions: [], resolver: { args: [{ name: 'a', required: true }] }, source: { file: 'A.java', line: 3 }, ...extra });
  assert.deepEqual(lintOperations([op()]), []);
  assert.deepEqual(lintOperations([op({ nestedFieldPermissions: [{ path: 'a', permissions: ['p:read'] }] })]), []);
  assert.deepEqual(lintOperations([op({ permissions: [] })], { expectPermissions: false }), []);
  assert.deepEqual(lintOperations([op({ resolver: null, permissions: [] })]), []);
});

test('triggers: schema required but code nullable; duplicates from the parser', () => {
  const op = { operationId: 'query.x', arguments: [{ name: 'a', required: true }], permissions: ['p'], dynamicPermission: false, nestedFieldPermissions: [], resolver: { args: [{ name: 'a', required: false }] }, source: { file: 'A.java', line: 3 } };
  assert.deepEqual(lintOperations([op]).map((l) => l.id), ['schema-required-code-nullable']);
  const dup = lintOperations([], { sdlDiagnostics: [{ file: 's.graphqls', line: 4, message: 'Query.a is declared twice.' }, { file: 's.graphqls', line: 9, message: 'Expected ":"' }] });
  assert.deepEqual(dup.map((l) => [l.id, l.operation, l.line]), [['duplicate-field', null, 4]]);
});

test('attachLints copies lints onto their operations; garbage input never throws', () => {
  const { merged, lints } = fixture();
  attachLints(merged.operations, lints);
  assert.equal(merged.operations.find((o) => o.operationId === 'query.searchItems').lints.length, 1);
  for (const input of [undefined, null, 5, [null, 5, {}], [{ operationId: 'q', resolver: {} }]]) assert.doesNotThrow(() => lintOperations(input));
  assert.doesNotThrow(() => lintOperations([], { sdlDiagnostics: null }));
});
