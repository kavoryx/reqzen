import assert from 'node:assert/strict';
import test from 'node:test';
import type { GraphqlInfo, GraphqlSchema } from '../../types/api.ts';
import { detectPagination, nextPageVariables, pagingSummary } from './pagination.ts';

const info = (over: Partial<GraphqlInfo> = {}): GraphqlInfo => ({
  field: 'orders', returnType: 'OrderPage', arguments: [
    { name: 'page', type: 'Int', typeRef: 'Int', list: false, required: false, default: '0', typeKind: 'scalar' },
    { name: 'size', type: 'Int', typeRef: 'Int', list: false, required: false, default: '20', typeKind: 'scalar' },
  ] as GraphqlInfo['arguments'], permissions: [], dynamicPermission: false, nestedFieldPermissions: [],
  paged: { pageArg: 'page', sizeArg: 'size', contentField: 'content' }, ...over,
});
const relaySchema = { types: { ItemConnection: { kind: 'object', fields: [{ name: 'edges' }, { name: 'pageInfo' }] } } } as unknown as GraphqlSchema;

test('detects page/size from the scan, with the defaults from the schema', () => {
  assert.deepEqual(detectPagination(info(), null), { kind: 'page', rootField: 'orders', pageArg: 'page', sizeArg: 'size', contentField: 'content', defaults: { page: 0, size: 20 } });
});

test('detects Relay-style first/after when the return type has pageInfo and edges', () => {
  const relay = info({ field: 'items', returnType: 'ItemConnection', paged: null, arguments: [
    { name: 'first', type: 'Int', typeRef: 'Int', list: false, required: false, default: null, typeKind: 'scalar' },
    { name: 'after', type: 'String', typeRef: 'String', list: false, required: false, default: null, typeKind: 'scalar' },
  ] as GraphqlInfo['arguments'] });
  assert.deepEqual(detectPagination(relay, relaySchema), { kind: 'cursor', rootField: 'items', afterArg: 'after', firstArg: 'first', itemsField: 'edges' });
  assert.equal(detectPagination(relay, null), null);
  assert.equal(detectPagination(info({ paged: null, arguments: [] }), null), null);
});

test('next page: page number goes up until totalPages or a short page', () => {
  const d = detectPagination(info(), null)!;
  const body = (rows: number, totalPages?: number) => JSON.stringify({ data: { orders: { content: Array.from({ length: rows }, (_v, i) => ({ id: i })), ...(totalPages ? { totalPages } : {}) } } });
  assert.deepEqual(nextPageVariables(d, { size: 20 }, body(20, 3)), { variables: { size: 20, page: 1 } });
  assert.deepEqual(nextPageVariables(d, { page: 2 }, body(20, 3)), { none: 'This is the last page.' });
  assert.deepEqual(nextPageVariables(d, {}, body(5)), { none: 'This is the last page.' });
  assert.deepEqual(nextPageVariables(d, {}, '{"data":null}'), { none: 'Send the request first.' });
});

test('next page: cursor uses endCursor and says when pageInfo is missing', () => {
  const d = { kind: 'cursor', rootField: 'items', afterArg: 'after', itemsField: 'edges' } as const;
  assert.deepEqual(nextPageVariables(d, { first: 2 }, { data: { items: { edges: [], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }), { variables: { first: 2, after: 'c1' } });
  assert.deepEqual(nextPageVariables(d, {}, { data: { items: { edges: [], pageInfo: { hasNextPage: false } } } }), { none: 'This is the last page.' });
  assert.match((nextPageVariables(d, {}, { data: { items: { edges: [] } } }) as { none: string }).none, /pageInfo/);
});

test('the paging summary names the reason', () => {
  assert.equal(pagingSummary({ pages: 3, stoppedBecause: 'done' }), 'Fetched 3 pages. All pages were fetched.');
  assert.match(pagingSummary({ pages: 20, stoppedBecause: 'cap' }), /20-page limit/);
  assert.equal(pagingSummary({ pages: 1, stoppedBecause: 'weird' }), 'Fetched 1 page.');
  assert.equal(pagingSummary(null), '');
});
