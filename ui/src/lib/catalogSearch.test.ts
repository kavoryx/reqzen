import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSearchCandidates, searchOperations } from './catalogSearch.ts';
import type { Operation } from '../types/api.ts';

const op = (operationId: string, method: string, pathTemplate: string, summary: string) =>
  ({ operationId, method, pathTemplate, summary, serviceName: 'shop-service', tags: [] }) as never;
const ops = [
  op('a', 'GET', '/shop/v1/orders', 'List orders'),
  op('b', 'POST', '/shop/v1/orders/{orderId}/cancel', 'Cancel an order'),
  op('c', 'GET', '/shop/v1/customers', 'List customers'),
];

test('an empty search returns every operation unchanged', () => {
  const c = buildSearchCandidates(ops, []);
  assert.equal(searchOperations(ops, c, '', undefined, []).length, 3);
});

test('a search narrows to the matching operations', () => {
  const c = buildSearchCandidates(ops, []);
  const found = searchOperations(ops, c, 'cancel order', undefined, []);
  assert.ok(found.length >= 1);
  assert.equal((found[0] as unknown as { operationId: string }).operationId, 'b');
});

test('candidate metadata combines GraphQL and populated custom fields in order', () => {
  const graphql: Operation = {
    operationId: 'g', serviceName: 'shop', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'query',
    graphql: { field: 'orders', returnType: 'Order', arguments: [], permissions: [], dynamicPermission: false, nestedFieldPermissions: [] },
    customFields: { owner: 'team-a', empty: '' },
  };
  const fields = [{ key: 'owner', label: 'Owner', visible: true }, { key: 'empty', label: 'Empty', visible: true }];
  assert.equal(buildSearchCandidates([graphql], fields)[0].metadata, 'query orders Order Owner team-a');
  assert.equal(buildSearchCandidates([{ ...graphql, protocol: 'rest' }], fields)[0].metadata, 'Owner team-a');
  assert.equal(buildSearchCandidates([{ ...graphql, protocol: 'rest' }], [])[0].metadata, '');
});
