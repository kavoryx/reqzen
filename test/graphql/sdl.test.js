const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseSdl, mergeSdl } = require('../../lib/graphql/sdl');

const dir = path.join(__dirname, '..', 'fixtures', 'graphql', 'schema');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const parseFixture = (name) => parseSdl(read(name), { file: name });

test('three-file schema: 9 queries (8 + 1 from extend type Query), 0 mutations', () => {
  const merged = mergeSdl(['query.graphqls', 'types.graphqls', 'inputs.graphqls'].map(parseFixture));
  assert.deepEqual(merged.diagnostics, []);
  const query = merged.types.get('Query');
  assert.equal(query.fields.length, 9);
  assert.ok(query.fields.some((f) => f.name === 'customer' && f.fromExtension));
  assert.equal(merged.types.get('Mutation'), undefined);
  assert.equal(query.extended, true);
});

test('field details: arguments, defaults, nullability, lists, descriptions', () => {
  const merged = mergeSdl(['query.graphqls', 'types.graphqls', 'inputs.graphqls'].map(parseFixture));
  const q = merged.types.get('Query');
  const field = (name) => q.fields.find((f) => f.name === name);
  const byRegion = field('itemsByRegion');
  assert.equal(byRegion.description, 'List items, optionally filtered by region.');
  assert.equal(byRegion.descriptionSource, 'blockString');
  assert.deepEqual(byRegion.args.map((a) => [a.name, a.type, a.nonNull]), [['region', 'String', true], ['page', 'Int', false], ['size', 'Int', false]]);
  const search = field('searchItems');
  assert.deepEqual(search.args.filter((a) => a.default !== undefined).map((a) => [a.name, a.default]), [['includeArchived', 'false'], ['includeDisabled', 'false']]);
  const sort = search.args.find((a) => a.name === 'sort');
  assert.equal(sort.list, true);
  assert.equal(sort.type, 'Sort');
  assert.equal(field('customers').typeRef, '[Customer!]!');
  assert.equal(field('customers').list, true);
  assert.equal(field('customers').nonNull, true);
  assert.equal(field('order').args[0].typeRef, 'ID!');
  assert.equal(field('customer').description, 'Single customer lookup');
  assert.equal(field('customer').descriptionSource, 'string');
  assert.equal(field('orders').args.find((a) => a.name === 'page').default, '0');
});

test('hash comments become descriptions and keep the raw text for internal markers', () => {
  const merged = mergeSdl(['query.graphqls'].map(parseFixture));
  const audit = merged.types.get('Query').fields.find((f) => f.name === 'auditExport');
  assert.match(audit.comment, /internal, service-to-service/);
  assert.equal(audit.descriptionSource, 'hashComment');
});

test('every definition kind', () => {
  const merged = mergeSdl(['query.graphqls', 'types.graphqls', 'inputs.graphqls'].map(parseFixture));
  const kinds = (name) => merged.types.get(name).kind;
  assert.equal(kinds('Item'), 'object');
  assert.equal(kinds('Node'), 'interface');
  assert.equal(kinds('SearchResult'), 'union');
  assert.deepEqual(merged.types.get('SearchResult').members, ['Item', 'Order']);
  assert.equal(kinds('OrderStatus'), 'enum');
  assert.deepEqual(merged.types.get('OrderStatus').values.map((v) => v.name), ['OPEN', 'SHIPPED', 'FULFILLED']);
  assert.equal(merged.types.get('OrderStatus').values[1].deprecated, true);
  assert.equal(merged.types.get('OrderStatus').values[1].deprecationReason, 'Use FULFILLED');
  assert.equal(kinds('Sort'), 'input');
  assert.equal(merged.types.get('Sort').fields[1].default, 'ASC');
  assert.equal(kinds('DateTime'), 'scalar');
  assert.equal(kinds('@auth'), 'directive');
  assert.deepEqual(merged.types.get('@auth').locations, ['FIELD_DEFINITION', 'OBJECT']);
  assert.equal(merged.types.get('Query').fields.find((f) => f.name === 'dynamicReport').deprecated, true);
});

test('implements, repeatable directives, schema block, block-string dedent, escapes', () => {
  const r = parseSdl(`schema { query: Root mutation: Change }
type Root implements Node & Other @key(fields: "id") { id: ID! }
directive @tag(name: String!) repeatable on OBJECT
"""
  Multi
    line
"""
type T { "say \\"hi\\"" a: Int }`);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.types.get('Root').interfaces, ['Node', 'Other']);
  assert.equal(r.types.get('Root').directives[0].name, 'key');
  assert.equal(r.types.get('@tag').repeatable, true);
  assert.equal(r.types.get('T').description, 'Multi\n  line');
  assert.equal(r.types.get('T').fields[0].description, 'say "hi"');
  assert.deepEqual(r.extensions.find((e) => e.extendsSchema).operationTypes, { query: 'Root', mutation: 'Change' });
});

test('malformed input yields diagnostics and the rest still parses', () => {
  const r = parseFixture('broken.graphqls');
  assert.ok(r.diagnostics.length >= 1);
  assert.ok(r.diagnostics.every((d) => d.file === 'broken.graphqls' && d.line >= 1 && d.message));
  for (const name of ['Good', 'Broken', 'AlsoGood', 'E']) assert.ok(r.types.has(name), name);
  assert.equal(r.types.get('AlsoGood').fields[0].typeRef, 'String!');
});

test('missing closing brace recovers at the next definition', () => {
  const r = parseSdl('type A { a: Int\n\ntype B { b: Int }\nenum C { X');
  assert.ok(r.types.has('A') && r.types.has('B') && r.types.has('C'));
  assert.ok(r.diagnostics.length >= 1);
});

test('garbage never throws', () => {
  const inputs = ['', '   ', '{', '}}}}', 'type', 'type {', 'extend', 'union =', 'enum E {', '"""unterminated', '"open', 'directive @', 'type T { a(: Int }', '\u0000\u0001', 'type T { a: [Int }', 'input I { a: Int = }', null, undefined, 42];
  for (const input of inputs) assert.doesNotThrow(() => parseSdl(input), JSON.stringify(input));
  const noise = Array.from({ length: 200 }, (_, i) => ['type', 'A', '{', '}', ':', '[', ']', '!', '(', ')', '@', '=', '"x"', 'enum', 'extend', 'union', '|'][(i * 7 + (i >> 2)) % 17]).join(' ');
  assert.doesNotThrow(() => parseSdl(noise));
});

test('mergeSdl: duplicate type across files is reported and the first is kept', () => {
  const a = parseSdl('type T { a: Int }', { file: 'a.graphqls' });
  const b = parseSdl('type T { b: Int }', { file: 'b.graphqls' });
  const merged = mergeSdl([a, b]);
  assert.equal(merged.types.get('T').fields.length, 1);
  assert.match(merged.diagnostics[0].message, /already defined in a\.graphqls/);
  assert.equal(merged.diagnostics[0].file, 'b.graphqls');
});

test('mergeSdl: duplicate field via extend, and extend with no base', () => {
  const merged = mergeSdl([parseSdl('type T { a: Int }', { file: 'a' }), parseSdl('extend type T { a: String b: Int }\nextend type Ghost { z: Int }', { file: 'b' })]);
  assert.deepEqual(merged.types.get('T').fields.map((f) => f.name), ['a', 'b']);
  assert.equal(merged.diagnostics.length, 2);
  assert.equal(merged.types.get('Ghost').extensionOnly, true);
  assert.equal(merged.types.get('Ghost').fields.length, 1);
});

test('large input stays fast', () => {
  const text = Array.from({ length: 3000 }, (_, i) => `type T${i} { a: Int b(x: Int = ${i}): [String!]! }`).join('\n');
  const start = Date.now();
  const r = parseSdl(text);
  assert.equal(r.types.size, 3000);
  assert.ok(Date.now() - start < 3000);
});
