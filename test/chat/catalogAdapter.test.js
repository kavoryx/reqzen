'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toChatCatalog } = require('../../lib/chat/catalogAdapter');
const { plan } = require('../../lib/chat/planner');
const { discover } = require('../../lib/chat/discovery');

const rest = (over = {}) => ({ operationId: 'svc.1', serviceId: 'shop-service', serviceName: 'shop-service', httpMethod: 'get', pathTemplate: '/orders/{orderId}', summary: 'Get an order', contractVersion: 'v1', visibility: 'PUBLIC', lifecycleStatus: 'ACTIVE', schemaComplete: true, definition: { pathParameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }], operation: { parameters: [{ name: 'expand', in: 'query', schema: { type: 'string', enum: ['items', 'customer'] } }] } }, ...over });
const gql = (over = {}) => ({ operationId: 'shop-service.query.items', serviceId: 'shop-service', serviceName: 'shop-service', protocol: 'graphql', operationType: 'query', httpMethod: 'POST', pathTemplate: '/graphql', summary: 'List items', visibility: 'PUBLIC', lifecycleStatus: 'ACTIVE', graphql: { field: 'items', returnType: 'ItemPage', returnTypeRef: 'ItemPage', returnTypeShape: { list: false, nonNull: false }, arguments: [{ name: 'page', type: 'Int', required: false }, { name: 'q', type: 'String', required: true, default: 'x' }], permissions: ['item:read'], paged: { pageArg: 'page', sizeArg: 'size', contentField: 'content' } }, ...over });
const schema = { types: { ItemPage: { kind: 'object', fields: [{ name: 'content', type: 'Item', typeRef: '[Item!]' }, { name: 'totalElements', type: 'Int' }] }, Item: { kind: 'object', fields: [{ name: 'id', type: 'ID' }, { name: 'name', type: 'String' }] } } };

test('REST operations become compact chat operations with path and query parameters', () => {
  const [op] = toChatCatalog([rest()]).operations;
  assert.equal(op.method, 'GET');
  assert.equal(op.path, '/orders/{orderId}');
  assert.equal(op.protocol, 'rest');
  assert.deepEqual(op.params.map((p) => [p.name, p.in, p.required]), [['orderId', 'path', true], ['expand', 'query', false]]);
  assert.deepEqual(op.params[1].enum, ['items', 'customer']);
  assert.equal(op.version, 'v1');
  assert.equal(op.deprecated, false);
});

test('response fields come from the first successful JSON response, following $refs, and a list gives its item fields', () => {
  const withResponse = (responses, components) => rest({ definition: { operation: { parameters: [], responses }, components: { schemas: components || {} } } });
  const ok = (schema) => ({ 200: { content: { 'application/json': { schema } } } });
  const [a] = toChatCatalog([withResponse(ok({ type: 'object', properties: { id: {}, status: {} } }))]).operations;
  assert.deepEqual(a.responseFields, ['id', 'status']);
  assert.equal(a.returns, 'object');
  const [b] = toChatCatalog([withResponse(ok({ type: 'array', items: { $ref: '#/components/schemas/Order' } }), { Order: { type: 'object', properties: { id: {}, total: {} } } })]).operations;
  assert.deepEqual(b.responseFields, ['id', 'total']);
  assert.equal(b.returns, 'list');
  const [c] = toChatCatalog([withResponse({ 500: { content: {} } })]).operations;
  assert.deepEqual(c.responseFields, []);
  const [d] = toChatCatalog([withResponse(ok({ $ref: '#/components/schemas/Loop' }), { Loop: { $ref: '#/components/schemas/Loop' } })]).operations;
  assert.deepEqual(d.responseFields, [], 'a reference loop ends');
});

test('GraphQL operations carry arguments, permissions, the list shape and the fields inside a page wrapper', () => {
  const [op] = toChatCatalog([gql()], { schemas: { 'shop-service': schema } }).operations;
  assert.equal(op.protocol, 'graphql');
  assert.equal(op.operationType, 'query');
  assert.deepEqual(op.params.map((p) => [p.name, p.in, p.required]), [['page', 'argument', false], ['q', 'argument', true]]);
  assert.equal(op.params[1].default, 'x');
  assert.deepEqual(op.responseFields, ['id', 'name'], 'the items inside the page, not the wrapper');
  assert.equal(op.returns, 'list');
  assert.deepEqual(op.permissions, ['item:read']);
});

test('hidden operations are dropped, internal and deprecated ones are flagged, and bad input is ignored', () => {
  const ops = toChatCatalog([rest({ operationId: 'a', visibility: 'HIDDEN' }), rest({ operationId: 'b', visibility: 'INTERNAL' }), rest({ operationId: 'c', lifecycleStatus: 'DEPRECATED' }), null, 42, { nope: true }]).operations;
  assert.deepEqual(ops.map((o) => o.operationId), ['b', 'c']);
  assert.equal(ops[0].internal, true);
  assert.equal(ops[1].deprecated, true);
  assert.deepEqual(toChatCatalog(undefined), { operations: [] });
});

test('the adapted catalog works with discovery and the planner', async () => {
  const catalog = toChatCatalog([rest({ operationId: 'shop-service.orders.get', summary: 'Get an order by id' }), rest({ operationId: 'shop-service.orders.list', pathTemplate: '/orders', summary: 'List orders', definition: { operation: { parameters: [] } } })]);
  const found = await discover({ query: 'get an order', catalog, limit: 3 });
  assert.ok(found.some((c) => c.operationId === 'shop-service.orders.get'), 'the adapted operation is found by its summary');
  const p = plan({ steps: [{ operationId: 'shop-service.orders.get', inputs: { orderId: '15' } }], catalog, environmentId: 'env-dev', confirm: 'all' });
  assert.equal(p.ok, true);
  assert.deepEqual(p.missing, []);
});
