const test = require('node:test');
const assert = require('node:assert/strict');
const merge = require('../lib/snapshotMerge');

const operation = (over = {}) => ({
  operationId: 'get-items',
  serviceId: 'items',
  serviceName: 'Items',
  contractVersion: 'v1',
  httpMethod: 'GET',
  pathTemplate: '/items/{id}',
  summary: 'Get item',
  ...over,
});
const snapshot = (operations, services = [{ serviceId: 'items', name: 'Items' }]) => ({
  format: 'api-explorer-snapshot',
  formatVersion: 1,
  services,
  operations,
  environments: [],
});

test('comparison normalizes trailing slashes and path parameter names', () => {
  const source = snapshot([operation({ pathTemplate: '/items/{itemId}/' })]);
  const destination = snapshot([operation({ pathTemplate: '/items/{id}' })]);
  assert.equal(merge.compare(source, destination)[0].category, 'changed');
  assert.equal(merge.compare(source, destination)[0].key,
    merge.identityKey(destination.operations[0]));
});

test('same method and path with a different definition is changed', () => {
  const row = merge.compare(
    snapshot([operation({ summary: 'Updated' })]),
    snapshot([operation({ summary: 'Original' })]),
  )[0];
  assert.equal(row.category, 'changed');
});

test('GET and POST on the same path are distinct identities', () => {
  const row = merge.compare(
    snapshot([operation({ operationId: 'post-item', httpMethod: 'POST' })]),
    snapshot([operation()]),
  )[0];
  assert.equal(row.category, 'new');
});

test('merge adds missing APIs, updates selected changes, and preserves the source', () => {
  const source = snapshot([
    operation({ operationId: 'new', pathTemplate: '/new' }),
    operation({ operationId: 'changed', summary: 'Updated' }),
  ]);
  const destination = snapshot([operation({ operationId: 'changed', summary: 'Original' })]);
  const before = structuredClone(source);
  const result = merge.merge(source, destination, [
    { index: 0, action: 'add' },
    { index: 1, action: 'update' },
  ]);
  assert.equal(result.snapshot.operations.length, 2);
  assert.equal(result.snapshot.operations.find((item) => item.operationId === 'changed').summary, 'Updated');
  assert.deepEqual(source, before);
});

test('operation id collisions and duplicate identities remain skipped', () => {
  const source = snapshot([operation({ operationId: 'same', pathTemplate: '/new' })]);
  const destination = snapshot([operation({ operationId: 'same', pathTemplate: '/old' })]);
  const row = merge.compare(source, destination)[0];
  assert.equal(row.category, 'collision');
  assert.equal(merge.merge(source, destination, [{ index: 0, action: 'add' }]).snapshot.operations.length, 1);
});
