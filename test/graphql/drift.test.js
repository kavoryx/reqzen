const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { scanGraphqlFiles } = require('../../lib/graphql/scan');
const rules = require('../../lib/graphql/rules');
const scanRules = require('../../lib/scanRules');
const { fromIntrospection, explainFailure, INTROSPECTION_QUERY } = require('../../lib/graphql/introspection');
const drift = require('../../lib/graphql/drift');
const { makeIntrospection } = require('../helpers/introspectionFixture');
const { readProject } = require('../helpers/graphqlProject');

function scanned() {
  const files = readProject(path.join(__dirname, '../fixtures/graphql-sample'));
  const set = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value;
  const out = scanGraphqlFiles({ files, rules: set, serviceName: 'shop-service', serviceId: 'svc', endpointFallback: '/api/graphql' });
  return { schema: out.schema, operations: out.operations.map((op) => ({ operationType: op.operationType, graphql: op.graphql })) };
}

const live = (mutate) => fromIntrospection(makeIntrospection(scanned().schema, scanned().operations, mutate));
const find = (report, kind, p) => report.findings.find((f) => f.kind === kind && (!p || f.path === p));

test('the introspection query is the standard one and names its fragment', () => {
  assert.match(INTROSPECTION_QUERY, /query IntrospectionQuery/);
  assert.match(INTROSPECTION_QUERY, /fragment TypeRef on __Type/);
  assert.match(INTROSPECTION_QUERY, /includeDeprecated: true/);
});

test('an introspection result converts to the compact model, with type references and arguments', () => {
  const model = live();
  assert.equal(model.rootTypes.query, 'Query');
  const orders = model.types.Query.fields.find((f) => f.name === 'orders');
  assert.equal(orders.typeRef, 'OrderPage');
  assert.deepEqual(orders.args.map((a) => a.name), ['customerId', 'status', 'page', 'size']);
  assert.equal(orders.args.find((a) => a.name === 'page').default, '0');
  assert.equal(model.types.OrderPage.fields.find((f) => f.name === 'content').typeRef, '[Order]');
  assert.deepEqual(model.types.OrderStatus.values, ['OPEN', 'SHIPPED', 'FULFILLED']);
  assert.equal(model.types.__Schema, undefined);
  assert.equal(model.types.String, undefined);
});

test('a schema.json style input without the data wrapper is accepted; garbage is refused', () => {
  const wrapped = makeIntrospection(scanned().schema, scanned().operations);
  assert.ok(Object.keys(fromIntrospection(wrapped.data).types).length > 3);
  assert.throws(() => fromIntrospection({ data: null }), /does not contain a GraphQL schema/);
  assert.throws(() => fromIntrospection('x'), /does not contain/);
});

test('failures are explained: disabled introspection, 401, other errors', () => {
  assert.match(explainFailure(200, '{"errors":[{"message":"GraphQL introspection is not allowed by Apollo Server"}]}'), /Introspection is disabled here; use scanned source or import SDL/);
  assert.match(explainFailure(401, '{"errors":[{"message":"Unauthorized"}]}'), /HTTP 401/);
  assert.match(explainFailure(500, 'oops'), /HTTP 500/);
  assert.equal(explainFailure(200, { data: { __schema: { types: [] } } }), '');
});

test('a live server that matches the scan reports no drift', () => {
  const s = scanned();
  const report = drift.driftAgainstLive({ scanned: s.schema, operations: s.operations, live: live(), previous: null });
  assert.equal(report.scanned.findings.length, 0, JSON.stringify(report.scanned.findings));
  assert.equal(report.previous, null);
});

test('drift cases are found and classified as breaking or not', () => {
  const s = scanned();
  const changed = live((types) => {
    const q = types.Query.fields;
    q.splice(q.findIndex((f) => f.name === 'order'), 1);                                  // field removed
    q.push({ name: 'newThing', type: 'String', typeRef: 'String', args: [] });             // field added
    q.find((f) => f.name === 'orders').args.push({ name: 'region', type: 'String', typeRef: 'String!' }); // required arg added
    q.find((f) => f.name === 'orders').args.find((a) => a.name === 'status').typeRef = 'OrderStatus!';     // optional -> required
    q.find((f) => f.name === 'orders').args.push({ name: 'note', type: 'String', typeRef: 'String' });     // optional arg added
    types.OrderStatus.values.splice(types.OrderStatus.values.indexOf('SHIPPED'), 1);       // enum value removed
    types.OrderStatus.values.push('CANCELLED');                                            // enum value added
    types.Order.fields.find((f) => f.name === 'total').typeRef = 'String';                 // type changed
    types.Order.fields.find((f) => f.name === 'id').typeRef = 'ID';                        // non-null -> nullable output
    types.Customer.fields.push({ name: 'phone', type: 'String', typeRef: 'String' });      // field added
    delete types.Item;                                                                     // type removed
  });
  const report = drift.driftAgainstLive({ scanned: s.schema, operations: s.operations, live: changed, previous: null }).scanned;
  const kinds = (severity) => report.findings.filter((f) => f.severity === severity).map((f) => `${f.kind}:${f.path}`);
  const breaking = kinds('breaking');
  for (const expected of ['field-removed:Query.order', 'arg-required-added:Query.orders(region)', 'arg-type-changed:Query.orders(status)', 'enum-value-removed:OrderStatus.SHIPPED', 'field-type-changed:Order.total', 'field-type-changed:Order.id', 'type-removed:Item']) {
    assert.ok(breaking.includes(expected), `${expected} should be breaking; got ${breaking.join(', ')}`);
  }
  const fine = kinds('non-breaking');
  for (const expected of ['field-added:Query.newThing', 'arg-added:Query.orders(note)', 'enum-value-added:OrderStatus.CANCELLED', 'field-added:Customer.phone']) {
    assert.ok(fine.includes(expected), `${expected} should be non-breaking; got ${fine.join(', ')}`);
  }
  assert.equal(report.summary.breaking, breaking.length);
  assert.deepEqual(report.findings.map((f) => f.severity).filter((v, i, a) => a.indexOf(v) === i), ['breaking', 'non-breaking']); // breaking first
});

test('nullability rules: output loosened is breaking, output tightened is not; input the other way round', () => {
  assert.equal(drift.compareRefs('Order!', 'Order', 'output').severity, 'breaking');
  assert.equal(drift.compareRefs('Order', 'Order!', 'output').severity, 'non-breaking');
  assert.equal(drift.compareRefs('[Item!]!', '[Item]!', 'output').severity, 'breaking');
  assert.equal(drift.compareRefs('String', 'String!', 'input').severity, 'breaking');
  assert.equal(drift.compareRefs('String!', 'String', 'input').severity, 'non-breaking');
  assert.equal(drift.compareRefs('Item', '[Item]', 'output').severity, 'breaking');
  assert.equal(drift.compareRefs('Int', 'Int', 'input'), null);
});

test('types that exist only on the server are counted, not listed, in the scanned comparison', () => {
  const s = scanned();
  const extra = live((types) => { types.Unrelated = { kind: 'object', fields: [{ name: 'x', type: 'String', typeRef: 'String' }] }; });
  const report = drift.driftAgainstLive({ scanned: s.schema, operations: s.operations, live: extra, previous: null }).scanned;
  assert.equal(report.findings.length, 0);
  assert.equal(report.summary.otherOnlyTypes, 1);
});

test('the change since the last fetch lists added types too', () => {
  const s = scanned();
  const before = live();
  const after = live((types) => { types.Brand = { kind: 'object', fields: [{ name: 'x', type: 'String', typeRef: 'String' }] }; });
  const report = drift.driftAgainstLive({ scanned: s.schema, operations: s.operations, live: after, previous: before });
  assert.ok(find(report.previous, 'type-added', 'Brand'));
  assert.equal(report.previous.summary.breaking, 0);
});

test('a differently named root type is compared by role', () => {
  const s = scanned();
  const renamed = fromIntrospection(makeIntrospection(s.schema, s.operations));
  renamed.types.RootQuery = renamed.types.Query;
  delete renamed.types.Query;
  renamed.rootTypes.query = 'RootQuery';
  const report = drift.driftAgainstLive({ scanned: s.schema, operations: s.operations, live: renamed, previous: null }).scanned;
  assert.equal(report.findings.length, 0);
});
