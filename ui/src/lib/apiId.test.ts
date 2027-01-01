import test from 'node:test';
import assert from 'node:assert/strict';
import { apiIdOf } from './apiId.ts';

// The same list is in test/apiId.test.js. If either implementation changes, both lists must still pass.
export const VECTORS: Array<[Record<string, unknown>, string]> = [
  [{ serviceName: 'shop', httpMethod: 'GET', pathTemplate: '/items/{id}', contractVersion: 'v1' }, 'api_1kp4l9n1we6'],
  [{ serviceName: 'shop', method: 'get', path: '/items/{itemId}', contractVersion: 'v1' }, 'api_1kp4l9n1we6'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'query', graphql: { field: 'orders' }, httpMethod: 'POST', pathTemplate: '/graphql' }, 'api_20mizcbrmol'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'query', graphqlField: 'customers', method: 'POST', path: '/graphql' }, 'api_13of16si774'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'mutation', graphqlField: 'orders' }, 'api_1f8lhlwoffk'],
  [{ serviceId: 'svc-1', httpMethod: 'POST', pathTemplate: '/graphql' }, 'api_1yk3u18gt1g'],
];

test('the page computes the same api ids as the main process', () => {
  for (const [api, expected] of VECTORS) assert.equal(apiIdOf(api), expected);
});

test('different GraphQL fields, types and REST routes get different ids; the same API gets the same id', () => {
  const ids = new Set(VECTORS.slice(2, 5).map(([api]) => apiIdOf(api)));
  assert.equal(ids.size, 3);
  assert.equal(apiIdOf(VECTORS[0][0]), apiIdOf(VECTORS[1][0]));
});
