const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { GRAPHQL_PRESETS, validate } = require('../../lib/graphql/rules');
const { parseSdl, mergeSdl } = require('../../lib/graphql/sdl');
const { scanResolvers } = require('../../lib/graphql/resolvers');
const { mergeGraphql } = require('../../lib/graphql/merge');

const root = path.join(__dirname, '..', 'fixtures', 'graphql');
const rules = validate(GRAPHQL_PRESETS['graphql-dgs']).value;
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const read = (dir) => walk(path.join(root, dir)).map((f) => ({ path: path.relative(root, f), text: fs.readFileSync(f, 'utf8') }));
const sdl = () => mergeSdl(read('schema').filter((f) => /query|types|inputs/.test(f.path)).map((f) => parseSdl(f.text, { file: f.path })));
const javaFiles = () => read('src').filter((f) => !/src\/test\//.test(f.path));
const fixtureMerge = () => mergeGraphql({ sdl: sdl(), resolvers: scanResolvers(javaFiles(), rules.resolvers), rules });
const find = (result, id) => result.operations.find((o) => o.operationId === id);

test('fixture: 9 queries, 0 mutations, 0 subscriptions', () => {
  const r = fixtureMerge();
  assert.equal(r.operations.filter((o) => o.type === 'query').length, 9);
  assert.equal(r.operations.filter((o) => o.type !== 'query').length, 0);
});

test('fixture warnings: only the two schema fields without a resolver', () => {
  const r = fixtureMerge();
  assert.deepEqual(r.warnings.map((w) => [w.code, w.field]).sort(), [['schema-field-without-resolver', 'customer'], ['schema-field-without-resolver', 'order']]);
  const w = r.warnings[0];
  assert.match(w.message, /has no resolver: check inheritance or federation/);
  assert.ok(w.file && w.line > 0);
});

test('matched fields: schema supplies arguments, code supplies permissions and source', () => {
  const r = fixtureMerge();
  const region = find(r, 'query.itemsByRegion');
  assert.deepEqual(region.arguments.map((a) => [a.name, a.required]), [['region', true], ['page', false], ['size', false]]);
  assert.deepEqual(region.permissions, ['admin:read']);
  assert.match(region.source.file, /ItemQueries\.java$/);
  assert.match(region.schemaSource.file, /query\.graphqls$/);
  assert.equal(region.returnType.type, 'ItemPage');
  assert.equal(find(r, 'query.orders').permissions[0], 'order:read');
  assert.deepEqual(find(r, 'query.itemsByCategory').permissions, ['item:read']);
});

test('arguments: defaults, input types, enums, a non-null argument with a default is optional', () => {
  const r = fixtureMerge();
  const search = find(r, 'query.searchItems');
  assert.deepEqual(search.arguments.filter((a) => a.default !== null).map((a) => [a.name, a.default]), [['includeArchived', 'false'], ['includeDisabled', 'false']]);
  const sort = search.arguments.find((a) => a.name === 'sort');
  assert.equal(sort.list, true);
  assert.equal(sort.inputType, 'Sort');
  assert.equal(sort.typeKind, 'input');
  const status = find(r, 'query.orders').arguments.find((a) => a.name === 'status');
  assert.deepEqual(status.enumValues, ['OPEN', 'SHIPPED', 'FULFILLED']);
});

test('description precedence: schema text, then Javadoc, then # comment', () => {
  const r = fixtureMerge();
  assert.equal(find(r, 'query.itemsByRegion').descriptionSource, 'blockString');
  const category = find(r, 'query.itemsByCategory');
  assert.equal(category.descriptionSource, 'javadoc');
  assert.match(category.description, /Finds items in a category\./);
  assert.equal(find(r, 'query.customer').descriptionSource, 'string');
  assert.equal(find(r, 'query.auditExport').descriptionSource, 'hashComment');
  assert.equal(find(r, 'query.searchItems').description, '');
});

test('nested field permissions with paths (root orders needs order:read, Order.customer needs customer:read)', () => {
  const r = fixtureMerge();
  const orders = find(r, 'query.orders');
  assert.deepEqual(orders.nestedFieldPermissions.map((n) => [n.path, n.permissions]), [['content.items', ['item:read']], ['content.customer', ['customer:read']]].sort((a, b) => 0));
  const order = find(r, 'query.order');
  assert.deepEqual(order.nestedFieldPermissions.map((n) => n.path).sort(), ['customer', 'items']);
  assert.deepEqual(find(r, 'query.itemsByRegion').nestedFieldPermissions, []);
});

test('visibility: annotation HIDDEN wins, schema comment marks INTERNAL, deprecation and dynamic permission carry over', () => {
  const r = fixtureMerge();
  assert.equal(find(r, 'query.auditExport').visibility, 'HIDDEN');
  const schemaOnly = mergeGraphql({ sdl: sdl(), resolvers: null, rules });
  assert.equal(find(schemaOnly, 'query.auditExport').visibility, 'INTERNAL');
  assert.equal(find(r, 'query.dynamicReport').dynamicPermission, true);
  assert.equal(find(r, 'query.dynamicReport').deprecated, true);
  assert.equal(find(r, 'query.dynamicReport').deprecationReason, 'Use orders');
  assert.equal(find(r, 'query.customers').deprecated, true);
});

test('schema only (SDL preset): no resolver warnings, all fields kept', () => {
  const r = mergeGraphql({ sdl: sdl(), resolvers: null, rules });
  assert.equal(r.operations.length, 9);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.operations.every((o) => o.source === null && o.permissions.length === 0));
});

test('resolver only: a resolver with no schema field is a warning', () => {
  const text = '@DgsComponent class A {\n @DgsQuery public Object ghost() { return null; }\n}';
  const r = mergeGraphql({ sdl: mergeSdl([parseSdl('type Query { real: Int }')]), resolvers: scanResolvers([{ path: 'A.java', text }], rules.resolvers), rules });
  assert.deepEqual(r.warnings.map((w) => [w.code, w.field]).sort(), [['resolver-without-schema-field', 'ghost'], ['schema-field-without-resolver', 'real']]);
});

test('a resolver argument the schema does not declare, and duplicate resolvers, are warnings', () => {
  const text = '@DgsComponent class A {\n @DgsQuery public Object real(@InputArgument String extra) { return null; }\n @DgsQuery(field = "real") public Object again() { return null; }\n}';
  const r = mergeGraphql({ sdl: mergeSdl([parseSdl('type Query { real: Int }')]), resolvers: scanResolvers([{ path: 'A.java', text }], rules.resolvers), rules });
  assert.deepEqual(r.warnings.map((w) => w.code).sort(), ['duplicate-resolver', 'resolver-argument-not-in-schema']);
});

test('parse diagnostics and fetchers for unknown types become warnings, never errors', () => {
  const text = '@DgsComponent class A {\n @DgsData(parentType = "Nope", field = "x") public Object x() { return null; }\n @DgsData(parentType = "Order", field = "missing") public Object y() { return null; }\n}';
  const broken = mergeSdl([parseSdl('type Query { real: Int }\ntype Order { id: ID }\ntype Bad {\n  x\n}', { file: 's.graphqls' })]);
  const r = mergeGraphql({ sdl: broken, resolvers: scanResolvers([{ path: 'A.java', text }], rules.resolvers), rules });
  const codes = r.warnings.map((w) => w.code);
  assert.ok(codes.includes('sdl-diagnostic'));
  assert.ok(codes.includes('fetcher-without-schema-type'));
  assert.ok(codes.includes('fetcher-without-schema-field'));
});

test('root type names come from the rules; hash comments are ignored when the rules do not allow them', () => {
  const custom = { ...rules, schema: { ...rules.schema, rootTypes: { query: 'Root', mutation: 'Change', subscription: '' }, descriptionSources: ['blockString'] } };
  const parsed = mergeSdl([parseSdl('# hello\ntype Root { a: Int }\ntype Change { b(x: Int! = 1): Int }')]);
  const r = mergeGraphql({ sdl: parsed, resolvers: null, rules: custom });
  assert.deepEqual(r.operations.map((o) => o.operationId), ['query.a', 'mutation.b']);
  assert.equal(r.operations[1].arguments[0].required, false);
});

test('garbage input does not throw', () => {
  for (const input of [undefined, null, {}, { sdl: {} }, { sdl: { types: new Map() }, resolvers: {} }, { sdl: { types: new Map([['Query', { fields: null }]]) } }]) {
    assert.doesNotThrow(() => mergeGraphql(input));
  }
});
