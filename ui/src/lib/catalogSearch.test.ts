import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSearchCandidates, searchOperations } from './catalogSearch.ts';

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
