const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../../lib/graphql/document.mjs');

test('the documented example: named operation, variables for set arguments only, nested selection', async () => {
  const { buildDocument } = await load();
  const r = buildDocument({
    operationType: 'query', field: 'orders',
    args: [{ name: 'tenantId', typeRef: 'String', value: 't1' }, { name: 'status', typeRef: 'String', value: 'OPEN' }, { name: 'page', typeRef: 'Int', value: 0 }, { name: 'size', typeRef: 'Int', value: 20 }, { name: 'sort', typeRef: '[Sort]', value: undefined }],
    selection: [{ name: 'content', children: [{ name: 'id' }, { name: 'status' }, { name: 'customer', children: [{ name: 'id' }, { name: 'name' }] }] }, { name: 'size' }],
  });
  assert.equal(r.query, `query Orders($tenantId: String, $status: String, $page: Int, $size: Int) {
  orders(tenantId: $tenantId, status: $status, page: $page, size: $size) {
    content {
      id
      status
      customer {
        id
        name
      }
    }
    size
  }
}`);
  assert.deepEqual(r.variables, { tenantId: 't1', status: 'OPEN', page: 0, size: 20 });
  assert.equal(r.operationName, 'Orders');
  assert.deepEqual(r.problems, []);
});

test('unset optional arguments are omitted; zero and false are values; empty strings and empty lists are unset', async () => {
  const { buildDocument } = await load();
  const r = buildDocument({ operationType: 'query', field: 'items', args: [{ name: 'a', typeRef: 'Int', value: 0 }, { name: 'b', typeRef: 'Boolean', value: false }, { name: 'c', typeRef: 'String', value: '' }, { name: 'd', typeRef: '[String]', value: [] }, { name: 'e', typeRef: 'String', value: null }], selection: [{ name: 'id' }] });
  assert.match(r.query, /^query Items\(\$a: Int, \$b: Boolean\) \{\n  items\(a: \$a, b: \$b\) \{/);
  assert.deepEqual(r.variables, { a: 0, b: false });
});

test('a required argument without a value is declared but has no variable; a defaulted one is left out', async () => {
  const { buildDocument } = await load();
  const r = buildDocument({ operationType: 'query', field: 'x', args: [{ name: 'r', typeRef: 'String!', required: true }, { name: 'd', typeRef: 'Int!', required: true, hasDefault: true }], selection: [{ name: 'id' }] });
  assert.match(r.query, /^query X\(\$r: String!\) \{/);
  assert.deepEqual(r.variables, {});
});

test('scalar return: no selection braces; mutation and subscription keywords; custom operation name', async () => {
  const { buildDocument } = await load();
  assert.equal(buildDocument({ operationType: 'query', field: 'count', args: [], selection: [] }).query, 'query Count {\n  count\n}');
  assert.match(buildDocument({ operationType: 'mutation', field: 'addItem', args: [{ name: 'input', typeRef: 'ItemInput!', value: { name: 'a' }, required: true }], selection: [{ name: 'id' }], operationName: 'AddOne' }).query, /^mutation AddOne\(\$input: ItemInput!\) \{\n  addItem\(input: \$input\) \{\n    id\n  \}\n\}$/);
  assert.match(buildDocument({ operationType: 'subscription', field: 'ticks', args: [], selection: [{ name: 'n' }] }).query, /^subscription Ticks \{/);
});

test('__typename option adds it to every selection set', async () => {
  const { buildDocument } = await load();
  const r = buildDocument({ operationType: 'query', field: 'a', args: [], selection: [{ name: 'b', children: [{ name: 'c' }] }], includeTypename: true });
  assert.equal(r.query, 'query A {\n  a {\n    __typename\n    b {\n      __typename\n      c\n    }\n  }\n}');
});

test('invalid names and types become problems, never exceptions', async () => {
  const { buildDocument } = await load();
  const r = buildDocument({ operationType: 'nope', field: 'bad name', args: [{ name: '1x', typeRef: 'String' }, { name: 'ok', typeRef: 'Str ing', value: 1 }, null], selection: [{ name: 'a b' }, null] });
  assert.ok(r.problems.length >= 4);
  for (const input of [undefined, null, 5, {}, { args: 5, selection: 5 }]) assert.doesNotThrow(() => buildDocument(input));
});

test('output is stable: the same input gives the same text', async () => {
  const { buildDocument } = await load();
  const input = { operationType: 'query', field: 'orders', args: [{ name: 'p', typeRef: 'Int', value: 1 }], selection: [{ name: 'content', children: [{ name: 'id' }] }] };
  assert.equal(buildDocument(input).query, buildDocument(JSON.parse(JSON.stringify(input))).query);
});

// --- S28: validation against the fixture schema ---
const fs = require('node:fs');
const path = require('node:path');
const { buildFromFolders } = require('../../lib/localScan');
const scanRules = require('../../lib/scanRules');

const sample = () => {
  const built = buildFromFolders([{ folder: path.join(__dirname, '..', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'x' }], { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value });
  const snapshot = JSON.parse(built.text);
  return { schema: snapshot.services[0].graphqlSchema, operations: snapshot.operations.filter((o) => o.protocol === 'graphql') };
};

// Every scalar field of the return type (and of its direct objects) so that the document is a realistic one.
function selectionFor(schema, typeName, depth = 0) {
  const def = schema.types[typeName];
  const out = [];
  for (const f of (def && def.fields) || []) {
    const t = schema.types[f.type];
    if (t && ['object', 'interface'].includes(t.kind)) { if (depth < 1) { const children = selectionFor(schema, f.type, depth + 1); if (children.length) out.push({ name: f.name, children }); } } else out.push({ name: f.name });
  }
  return out;
}

test('S28: a generated document is valid for every operation of the fixture', async () => {
  const { buildDocument, validateDocument } = await load();
  const { schema, operations } = sample();
  assert.equal(operations.length, 9);
  for (const op of operations) {
    const g = op.graphql;
    const args = g.arguments.map((a) => ({ name: a.name, typeRef: a.typeRef, required: a.required, hasDefault: a.default !== null, value: a.required ? 'x' : undefined }));
    const doc = buildDocument({ operationType: op.operationType, field: g.field, args, selection: selectionFor(schema, g.returnType) });
    const problems = validateDocument(doc.query, { schema, root: { type: op.operationType, field: g.field, returnType: g.returnType, arguments: g.arguments } });
    assert.deepEqual(problems, [], `${g.field}\n${doc.query}`);
  }
});

test('S28: the validator reports each kind of mistake', async () => {
  const { validateDocument } = await load();
  const { schema, operations } = sample();
  const orders = operations.find((o) => o.graphql.field === 'orders').graphql;
  const check = (query) => validateDocument(query, { schema, root: { type: 'query', field: 'orders', returnType: orders.returnType, arguments: orders.arguments } });
  assert.deepEqual(check('query O { orders { content { id } } }'), []);
  assert.ok(check('query O { orders { content { nope } } }').some((p) => /no field "nope"/.test(p)));
  assert.ok(check('query O { orders }').some((p) => /needs a selection/.test(p)));
  assert.ok(check('query O { orders { totalPages { x } } }').some((p) => /plain value/.test(p)));
  assert.ok(check('query O { orders(bogus: 1) { content { id } } }').some((p) => /no argument "bogus"/.test(p)));
  assert.ok(check('query O($a: String) { orders { content { id } } }').some((p) => /declared but not used/.test(p)));
  assert.ok(check('query O { orders(status: $s) { content { id } } }').some((p) => /used but not declared/.test(p)));
  assert.ok(check('mutation O { orders { content { id } } }').some((p) => /is a mutation but/.test(p)));
  assert.ok(check('query O { other { id } }').some((p) => /asks for "other"/.test(p)));
  assert.ok(check('query O($a: Nope) { orders(status: $a) { content { id } } }').some((p) => /unknown type Nope/.test(p)));
  assert.ok(check('query O { orders { content { id } ').length > 0);
  const required = operations.find((o) => o.graphql.field === 'itemsByRegion').graphql;
  const missing = validateDocument('query I { itemsByRegion { content { id } } }', { schema, root: { type: 'query', field: 'itemsByRegion', returnType: required.returnType, arguments: required.arguments } });
  assert.ok(missing.some((p) => /required argument "region"/.test(p)));
});

test('S28: the validator never throws on garbage', async () => {
  const { validateDocument } = await load();
  for (const q of ['', '{', '}}}', 'query', 'query {', 'query ($', 'query ($a', 'query ($a:', '"', '\u0000', 'query A { a(', 'query A { a(b: [', null, undefined, 5]) {
    assert.doesNotThrow(() => validateDocument(q, undefined));
    assert.doesNotThrow(() => validateDocument(q, { schema: { types: {} }, root: { type: 'query', field: 'a', returnType: 'X', arguments: [] } }));
  }
});

test('S28: snapshot of the documented example', async () => {
  const { buildDocument } = await load();
  const file = path.join(__dirname, '..', 'fixtures', 'graphql-document-expected.txt');
  const r = buildDocument({ operationType: 'query', field: 'orders', args: [{ name: 'customerId', typeRef: 'String', value: 'c1' }, { name: 'status', typeRef: 'OrderStatus', value: 'OPEN' }, { name: 'page', typeRef: 'Int', value: 0 }], selection: [{ name: 'content', children: [{ name: 'id' }, { name: 'status' }] }, { name: 'totalPages' }] });
  const text = `${r.query}\n${JSON.stringify(r.variables)}\n`;
  if (process.env.UPDATE_SNAPSHOTS === '1') fs.writeFileSync(file, text);
  assert.equal(text, fs.readFileSync(file, 'utf8'));
});
