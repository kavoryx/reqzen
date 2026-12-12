const test = require('node:test');
const assert = require('node:assert/strict');
const inv = require('../../lib/graphql/invoke');
const confirmations = require('../../lib/confirmations');
const { classifyResult } = require('../../lib/resultClassifier');

const prod = { environmentId: 'p', name: 'Production', production: true };
const gqlOp = (operationType) => ({ protocol: 'graphql', operationType, httpMethod: 'POST' });
const body = (query) => ({ mode: 'graphql', query, variables: '{}' });
const needs = (op, query) => confirmations.requiredFor({}, prod, inv.confirmationMethod(op, 'POST', query === undefined ? null : body(query)));

test('document types: anonymous, named, multiple, and noise', () => {
  assert.deepEqual(inv.documentOperationTypes('{ a }'), ['query']);
  assert.deepEqual(inv.documentOperationTypes('query Q($x: Int = 1) { a(x: $x) { b } }'), ['query']);
  assert.deepEqual(inv.documentOperationTypes('mutation M { a }'), ['mutation']);
  assert.deepEqual(inv.documentOperationTypes('query A { a } mutation B { b }'), ['query', 'mutation']);
  assert.deepEqual(inv.documentOperationTypes('# mutation nope\nquery A { a(s: "mutation x { y }") }'), ['query']);
  assert.deepEqual(inv.documentOperationTypes('query A { mutation }'), ['query']); // a field named mutation
  assert.equal(inv.documentOperationTypes(''), null);
  assert.equal(inv.documentOperationTypes('query A { a '), null);
});

test('any mutation wins; unreadable documents count as mutations', () => {
  assert.equal(inv.documentOperationType('query A { a } mutation B { b }'), 'mutation');
  assert.equal(inv.documentOperationType('query A { a'), 'mutation');
  assert.equal(inv.documentOperationType('subscription S { s }'), 'subscription');
  assert.equal(inv.documentOperationType('{ a }'), 'query');
});

test('a query is a read and a mutation is a write for confirmations, although both are POST', () => {
  assert.equal(needs(gqlOp('query'), 'query Q { a }'), false);
  assert.equal(needs(gqlOp('mutation'), 'mutation M { a }'), true);
  assert.equal(needs(null, 'query Q { a }'), false); // custom GraphQL request
  assert.equal(needs(null, 'mutation M { a }'), true);
});

test('editing a query operation into a mutation document still asks', () => {
  assert.equal(needs(gqlOp('query'), 'mutation Sneaky { deleteAll }'), true);
  assert.equal(needs(gqlOp('query'), 'query Q { a'), true);
  assert.equal(needs(gqlOp('mutation'), 'query Q { a }'), true); // declared mutation is never relaxed
});

test('a GraphQL operation sent with a non-GraphQL body is treated as a write', () => {
  assert.equal(inv.confirmationMethod(gqlOp('query'), 'POST', { mode: 'raw', value: '{"query":"mutation { x }"}' }), 'POST');
  assert.equal(inv.confirmationMethod(gqlOp('query'), 'POST', null), 'POST');
});

test('REST is unchanged', () => {
  assert.equal(inv.confirmationMethod({ httpMethod: 'POST' }, 'POST', null), 'POST');
  assert.equal(inv.confirmationMethod({ httpMethod: 'GET' }, 'GET', null), 'GET');
  assert.equal(inv.confirmationMethod(null, 'DELETE', { mode: 'raw', value: 'x' }), 'DELETE');
});

test('history type is the document type, never weaker than declared', () => {
  assert.equal(inv.effectiveOperationType(gqlOp('query'), body('mutation M { a }')), 'mutation');
  assert.equal(inv.effectiveOperationType(gqlOp('mutation'), body('query Q { a }')), 'mutation');
  assert.equal(inv.effectiveOperationType(gqlOp('query'), body('{ a }')), 'query');
});

const ok = (b, status = 200) => classifyResult({ protocol: 'graphql', status, body: b });
test('server outcomes are classified', () => {
  assert.equal(ok('{"data":{"a":1}}').class, 'success');
  const partial = ok('{"data":{"a":1,"b":null},"errors":[{"message":"b failed","path":["b"],"extensions":{"code":"FORBIDDEN"}}]}');
  assert.equal(partial.class, 'partial');
  assert.deepEqual(partial.reasons, ['b failed']);
  assert.equal(ok('{"data":null,"errors":[{"message":"bad"}]}').class, 'failed');
  assert.equal(ok('{"errors":[{"message":"Unauthorized"}]}', 401).class, 'failed');
  assert.deepEqual(ok('{"errors":[{"message":"Unauthorized"}]}', 401).reasons, ['HTTP 401', 'Unauthorized']);
  assert.equal(ok('<html>nope</html>').class, 'failed');
  assert.equal(ok('{"data":null}').class, 'failed');
});

test('the operation name is sent when the document has exactly one named operation', () => {
  assert.equal(inv.singleOperationName('query Orders($a: Int) { orders(a: $a) { id } }'), 'Orders');
  assert.equal(inv.singleOperationName('mutation Save { save }'), 'Save');
  assert.equal(inv.singleOperationName('{ orders }'), '');
  assert.equal(inv.singleOperationName('query A { a } query B { b }'), '');
  assert.equal(inv.singleOperationName('# query Fake\nquery Real { a }'), 'Real');
});

test('serialization adds operationName when the body does not carry one', async () => {
  const { serializeRequestBody } = require('../../lib/requestBody');
  const named = await serializeRequestBody({ mode: 'graphql', query: 'query Orders { orders }', variables: '{}' }, {});
  assert.equal(JSON.parse(named.body).operationName, 'Orders');
  const anonymous = await serializeRequestBody({ mode: 'graphql', query: '{ orders }', variables: '{}' }, {});
  assert.equal('operationName' in JSON.parse(anonymous.body), false);
  const explicit = await serializeRequestBody({ mode: 'graphql', query: 'query A { a } query B { b }', variables: '{}', operationName: 'B' }, {});
  assert.equal(JSON.parse(explicit.body).operationName, 'B');
});
