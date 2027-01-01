import test from 'node:test';
import assert from 'node:assert/strict';
import { isOperation, parseSnapshot, fieldLabel, apiFieldsFor, fieldId, moveApiField, apiFieldValue, operationParameters, requestBuilderParameters, libraryItem, sameLibraryItem, libraryItemLabel, libraryItemKey, matchesRecent, versionFor, routeUrl } from './snapshot.ts';
import type { Operation, Snapshot, ApiFieldDefinition } from '../types/api.ts';

const op = (extra: Record<string, unknown> = {}) => ({ operationId: 'o1', httpMethod: 'GET', pathTemplate: '/shop/v1/items/{id}', serviceName: 'shop', ...extra }) as unknown as Operation;

test('isOperation needs the four identifying strings', () => {
  assert.equal(isOperation(op()), true);
  assert.equal(isOperation({ operationId: 'x' }), false);
  assert.equal(isOperation(null), false);
});

test('parseSnapshot accepts the format, drops bad entries, and rejects other files', () => {
  const text = JSON.stringify({ format: 'api-explorer-snapshot', services: [{ name: 'shop' }, { nope: 1 }], operations: [op(), { bad: true }] });
  const s = parseSnapshot(text);
  assert.equal(s.operations.length, 1);
  assert.deepEqual(s.services, [{ serviceId: 'shop', name: 'shop' }]);
  assert.deepEqual(s.environments, []);
  assert.throws(() => parseSnapshot('{"format":"other"}'), /not a supported/);
  assert.throws(() => parseSnapshot('nope'));
});

test('fieldLabel makes readable labels', () => {
  assert.equal(fieldLabel('contractVersion'), 'Contract Version');
  assert.equal(fieldLabel('lifecycle_status'), 'Lifecycle Status');
});

test('apiFieldsFor keeps saved order, adds operation and custom fields', () => {
  const snapshot = { format: 'api-explorer-snapshot', services: [], operations: [op({ extraThing: 1 })], environments: [], serviceOverrides: [],
    customFieldDefinitions: [{ key: 'owner', label: 'Owner', visible: true }], apiFieldDefinitions: [] } as unknown as Snapshot;
  const fields = apiFieldsFor(snapshot);
  const ids = fields.map(fieldId);
  assert.ok(ids.includes('operation:extraThing'));
  assert.ok(ids.includes('custom:owner'));
  assert.equal(new Set(ids).size, ids.length);
  const reversed = { ...snapshot, apiFieldDefinitions: [...fields].reverse() } as Snapshot;
  assert.deepEqual(apiFieldsFor(reversed).map(fieldId), [...ids].reverse());
});

test('moveApiField moves one field and ignores unknown ids', () => {
  const f = (key: string) => ({ kind: 'operation', key, label: key, visible: true }) as ApiFieldDefinition;
  const fields = [f('a'), f('b'), f('c')];
  assert.deepEqual(moveApiField(fields, 'operation:a', 'operation:c').map((x) => x.key), ['b', 'c', 'a']);
  assert.equal(moveApiField(fields, 'operation:a', 'operation:zzz'), fields);
  assert.equal(moveApiField(fields, 'operation:a', 'operation:a'), fields);
});

test('apiFieldValue shows dashes for empty values and JSON for objects', () => {
  const field = (kind: string, key: string) => ({ kind, key, label: key, visible: true }) as ApiFieldDefinition;
  assert.equal(apiFieldValue(op(), field('operation', 'summary')), '—');
  assert.equal(apiFieldValue(op({ summary: 'S' }), field('operation', 'summary')), 'S');
  assert.equal(apiFieldValue(op({ definition: { a: 1 } }), field('operation', 'definition')), '{"a":1}');
  assert.equal(apiFieldValue(op({ customFields: { owner: 'me' } }), field('custom', 'owner')), 'me');
  assert.equal(apiFieldValue(op(), field('operation', 'contractVersion')), 'v1');
});

test('parameters come from the operation or its definition, without duplicates', () => {
  assert.deepEqual(operationParameters(op({ parameters: [{ name: 'a', in: 'query' }] })), [{ name: 'a', in: 'query' }]);
  const fromDefinition = op({ definition: { pathParameters: [{ name: 'id', in: 'path' }], operation: { parameters: [{ name: 'id', in: 'path' }, { name: 'h', in: 'header' }, { name: 'q', in: 'query' }] } } });
  assert.deepEqual(operationParameters(fromDefinition).map((p) => p.name), ['id', 'h', 'q']);
  assert.deepEqual(requestBuilderParameters(fromDefinition, false).map((p) => p.name), ['id', 'q']);
  assert.deepEqual(requestBuilderParameters(fromDefinition, true).map((p) => p.name), ['id', 'h', 'q']);
});

test('library items copy the identifying fields and compare by method, path, service and version', () => {
  const item = libraryItem(op({ contractVersion: 'v1', summary: 'List' }));
  assert.equal(item.summary, 'List');
  assert.equal(sameLibraryItem(item, { ...item, summary: 'other' }), true);
  assert.match(item.apiId || '', /^api_/);
  assert.equal(sameLibraryItem(item, { ...item, httpMethod: 'POST', apiId: undefined }), false);
});

test('versionFor prefers the explicit version, then the path, then a dash', () => {
  assert.equal(versionFor(op({ contractVersion: ' v9 ' })), 'v9');
  assert.equal(versionFor(op({ pathTemplate: '/x/v2.1/y' })), 'v2.1');
  assert.equal(versionFor(op({ pathTemplate: '/x/y' })), '—');
});

test('routeUrl joins base and path, encodes values and keeps {variables}', () => {
  const env = { environmentId: 'e', name: 'E', baseUrl: 'https://h.test/' } as never;
  assert.equal(routeUrl(op(), env, { id: 'a b/c' }), 'https://h.test/shop/v1/items/a%20b%2Fc');
  assert.equal(routeUrl(op(), env, { id: '{{token}}' }), 'https://h.test/shop/v1/items/{{token}}');
  assert.equal(routeUrl(op({ pathTemplate: 'x' }), undefined, {}), '/x');
});

test('parseSnapshot keeps the GraphQL schema stored with a service and ignores a malformed one', () => {
  const text = (schema: unknown) => JSON.stringify({
    format: 'api-explorer-snapshot',
    services: [{ serviceId: 's1', name: 'shop', graphqlSchema: schema }],
    operations: [],
  });
  const kept = parseSnapshot(text({ types: { Item: { kind: 'object', fields: [] } } }));
  assert.deepEqual(kept.services[0].graphqlSchema, { types: { Item: { kind: 'object', fields: [] } } });
  assert.equal(parseSnapshot(text('nope')).services[0].graphqlSchema, undefined);
  assert.equal(parseSnapshot(text({ types: [] })).services[0].graphqlSchema, undefined);
  assert.equal(parseSnapshot(text(undefined)).services[0].graphqlSchema, undefined);
});

const gql = (field: string, type = 'query') => op({ operationId: `svc.${type}.${field}`, httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: type, graphql: { field, returnType: 'X', arguments: [], permissions: [], dynamicPermission: false } });

test('two GraphQL fields on one address are different saved APIs', () => {
  const orders = libraryItem(gql('orders'));
  const customers = libraryItem(gql('customers'));
  assert.equal(orders.protocol, 'graphql');
  assert.equal(orders.graphqlField, 'orders');
  assert.equal(sameLibraryItem(orders, customers), false);
  assert.equal(sameLibraryItem(orders, libraryItem(gql('orders'))), true);
  assert.equal(sameLibraryItem(orders, libraryItem(gql('orders', 'mutation'))), false);
  assert.notEqual(libraryItemKey(orders), libraryItemKey(customers));
});

test('a saved API is named by its GraphQL type and field, or by its address for REST', () => {
  assert.equal(libraryItemLabel(libraryItem(gql('orders'))), 'query orders');
  assert.equal(libraryItemLabel(libraryItem(gql('addOrder', 'mutation'))), 'mutation addOrder');
  assert.equal(libraryItemLabel(libraryItem(op())), '/shop/v1/items/{id}');
  assert.equal(libraryItemLabel({ path: '/graphql' }), '/graphql');
});

test('a recent entry matches the catalog API with the same api id, and no other', () => {
  const recent = (field: string) => ({ operation: { method: 'POST', path: '/graphql', serviceName: 'shop', contractVersion: '', protocol: 'graphql', operationType: 'query', graphqlField: field } });
  assert.equal(matchesRecent(gql('orders'), recent('orders')), true);
  assert.equal(matchesRecent(gql('customers'), recent('orders')), false);
  assert.equal(matchesRecent(op(), { operation: { method: 'GET', path: '/shop/v1/items/{itemId}', serviceName: 'shop', contractVersion: '' } }), true);
  assert.equal(matchesRecent(op(), { apiId: libraryItem(op()).apiId, operation: { method: 'GET', path: '/other', serviceName: 'x' } }), true);
});
