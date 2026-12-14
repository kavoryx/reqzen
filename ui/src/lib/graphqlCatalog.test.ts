import test from 'node:test';
import assert from 'node:assert/strict';
import type { Operation } from '../types/api.ts';
import { applyCatalogFilters, countByProtocol, graphqlSearchText, kindLabel, matchesProtocol, needsPermission, pathLabel, permissionsOf } from './graphqlCatalog.ts';

const rest: Operation = { operationId: 'r1', serviceName: 's', httpMethod: 'GET', pathTemplate: '/items' };
const gql = (extra: Record<string, unknown> = {}, type = 'query'): Operation => ({
  operationId: 'g1', serviceName: 's', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: type,
  graphql: { field: 'orders', returnType: 'OrderPage', arguments: [{ name: 'customerId', type: 'String', required: false }, { name: 'page', type: 'Int', required: false }], permissions: ['order:read'], dynamicPermission: false, nestedFieldPermissions: [{ path: 'content.customer', permissions: ['customer:read'], dynamicPermission: false }], ...extra },
} as Operation);

test('kind label: HTTP method for REST, QUERY / MUTATION / SUBSCRIPTION for GraphQL', () => {
  assert.equal(kindLabel(rest), 'GET');
  assert.equal(kindLabel(gql()), 'QUERY');
  assert.equal(kindLabel(gql({}, 'mutation')), 'MUTATION');
  assert.equal(kindLabel(gql({}, 'subscription')), 'SUBSCRIPTION');
  assert.equal(kindLabel({ ...gql(), operationType: undefined }), 'QUERY');
});

test('path label is the field for GraphQL and the path for REST', () => {
  assert.equal(pathLabel(rest), '/items');
  assert.equal(pathLabel(gql()), 'orders');
  assert.equal(pathLabel({ ...gql(), graphql: undefined }), '/graphql');
});

test('search text covers field, return type, argument names and permissions; REST adds nothing', () => {
  const text = graphqlSearchText(gql());
  for (const word of ['orders', 'OrderPage', 'customerId', 'page', 'order:read', 'customer:read', 'query']) assert.ok(text.includes(word), word);
  assert.equal(graphqlSearchText(rest), '');
});

test('needs permission: literal, dynamic, nested; never for REST', () => {
  assert.equal(needsPermission(gql()), true);
  assert.equal(needsPermission(gql({ permissions: [], nestedFieldPermissions: [], dynamicPermission: true })), true);
  assert.equal(needsPermission(gql({ permissions: [], nestedFieldPermissions: [] })), false);
  assert.equal(needsPermission(gql({ permissions: [] })), true);
  assert.equal(needsPermission(rest), false);
  assert.deepEqual(permissionsOf(gql()), ['order:read']);
  assert.deepEqual(permissionsOf(rest), []);
});

test('protocol filter and the permission filter combine', () => {
  const none = gql({ permissions: [], nestedFieldPermissions: [] });
  const all = [rest, gql(), none];
  assert.equal(applyCatalogFilters(all, 'all', false).length, 3);
  assert.deepEqual(applyCatalogFilters(all, 'rest', false), [rest]);
  assert.equal(applyCatalogFilters(all, 'graphql', false).length, 2);
  assert.deepEqual(applyCatalogFilters(all, 'graphql', true), [all[1]]);
  assert.equal(applyCatalogFilters(all, 'all', true).length, 1);
  assert.equal(matchesProtocol(rest, 'graphql'), false);
  assert.deepEqual(countByProtocol(all), { rest: 1, graphql: 2 });
});
