'use strict';
// Small catalog fixtures for the readiness tests: one well-documented operation, one poor one, one with nothing but a path.
const good = () => ({
  operationId: 'op-good', revisionId: 'rev-good', serviceName: 'Shop', httpMethod: 'GET', pathTemplate: '/orders/{orderId}', lifecycleStatus: 'ACTIVE', visibility: 'PUBLIC',
  summary: 'Returns one order by its id',
  description: 'Returns a single order with its lines and current status. Use it after placing an order to follow its progress. Read-only and safe to retry.',
  definition: { operation: {
    operationId: 'getOrder', security: [{ bearer: [] }],
    parameters: [{ name: 'orderId', in: 'path', required: true, description: 'The order identifier, as returned when it was placed.', schema: { type: 'string', example: 'o-1001' } }],
    responses: { 200: { description: 'The order', content: { 'application/json': { example: { id: 'o-1001' }, schema: { type: 'object' } } } }, 404: { description: 'No order has that id' }, 500: { description: 'The service failed' } },
  } },
});
const poor = () => ({
  operationId: 'op-poor', revisionId: 'rev-poor', serviceName: 'Shop', httpMethod: 'POST', pathTemplate: '/Orders/doIt', lifecycleStatus: 'ACTIVE', visibility: 'PUBLIC',
  summary: 'Orders', description: 'Orders',
  definition: { operation: { parameters: [{ name: 'qty', in: 'query', schema: { type: 'integer' } }, { name: 'note', in: 'header' }], responses: { 200: { description: 'OK' } } } },
});
const bare = () => ({ operationId: 'op-bare', revisionId: 'rev-bare', serviceName: 'Shop', httpMethod: 'DELETE', pathTemplate: '/x', definition: {} });
const graphql = () => ({ operationId: 'op-gql', revisionId: 'rev-gql', serviceName: 'Shop', protocol: 'graphql', graphql: { operationType: 'query' }, httpMethod: 'POST', pathTemplate: '/graphql', summary: 'Lists orders with filters', description: 'Lists orders. Filter by status or customer; returns a page of orders with their totals.', definition: { operation: { parameters: [] } } });
module.exports = { good, poor, bare, graphql };
