const test = require('node:test');
const assert = require('node:assert/strict');
const { keyOf } = require('../../lib/operationIdentity');
const overridesLib = require('../../lib/workspace/overrides');
const { mergeRescan, removeOrphans } = require('../../lib/workspace/mergeRescan');

const op = (method, p, extra = {}) => ({ operationId: `${method} ${p}`, serviceName: 'shop-service', serviceId: 'svc', protocol: 'rest', operationType: 'rest', httpMethod: method, pathTemplate: p, contractVersion: 'v1', summary: `${method} ${p}`, description: '', customFields: {}, ...extra });
const gql = (field, extra = {}) => ({ operationId: `query.${field}`, serviceName: 'shop-service', serviceId: 'svc', protocol: 'graphql', operationType: 'query', httpMethod: 'POST', pathTemplate: '/graphql', contractVersion: 'v1', summary: field, graphql: { field }, customFields: {}, ...extra });

test('an edit remembers what the scan said, an edit equal to the scan is no edit, and an empty override disappears', () => {
  const orders = op('GET', '/v1/orders');
  let list = overridesLib.edit([], orders, 'summary', 'List all orders');
  assert.deepEqual(list[0].edits.summary, { value: 'List all orders', base: 'GET /v1/orders' });
  assert.equal(list[0].identity, keyOf(orders));
  list = overridesLib.edit(list, orders, 'customFields.owner', 'Team Orders');
  assert.deepEqual(Object.keys(list[0].edits).sort(), ['customFields.owner', 'summary']);
  list = overridesLib.edit(list, orders, 'summary', 'GET /v1/orders');
  assert.deepEqual(Object.keys(list[0].edits), ['customFields.owner']);
  assert.deepEqual(overridesLib.edit(list, orders, 'customFields.owner', null), []);
  assert.equal(overridesLib.apply(orders, { edits: { summary: { value: 'X', base: null } } }).summary, 'X');
  assert.throws(() => overridesLib.edit([], orders, 'httpMethod', 'PUT'), /cannot be edited/);
  assert.throws(() => overridesLib.edit([], orders, 'summary', 'x'.repeat(1001)), /1,000 characters/);
});

test('your edit survives a rescan when the code did not change that field', () => {
  const before = [op('GET', '/v1/orders')];
  const overrides = overridesLib.edit([], before[0], 'summary', 'List all orders');
  const after = [op('GET', '/v1/orders', { definition: { changed: true } })];
  const merged = mergeRescan({ scanned: after, previous: before, overrides });
  assert.equal(merged.operations[0].summary, 'List all orders');
  assert.deepEqual(merged.report.conflicts, []);
  assert.equal(merged.report.preserved, 1);
  assert.deepEqual(merged.report.codeChanged, [{ identity: keyOf(after[0]), operationId: 'GET /v1/orders', fields: ['definition'] }]);
  assert.deepEqual(merged.overrides, overrides);
});

test('when only the code changed a field, the code wins and it is reported as changed in code', () => {
  const before = [op('GET', '/v1/orders', { description: 'Old text' })];
  const after = [op('GET', '/v1/orders', { description: 'New text' })];
  const merged = mergeRescan({ scanned: after, previous: before, overrides: [] });
  assert.equal(merged.operations[0].description, 'New text');
  assert.deepEqual(merged.report.codeChanged[0].fields, ['description']);
});

test('when both changed the same field, your edit wins, the conflict is listed once with all three values, and the next rescan is quiet', () => {
  const before = [op('GET', '/v1/orders', { summary: 'Orders' })];
  const overrides = overridesLib.edit([], before[0], 'summary', 'My orders');
  const after = [op('GET', '/v1/orders', { summary: 'Order list' })];
  const first = mergeRescan({ scanned: after, previous: before, overrides });
  assert.equal(first.operations[0].summary, 'My orders');
  assert.deepEqual(first.report.conflicts, [{ identity: keyOf(after[0]), operationId: 'GET /v1/orders', field: 'summary', base: 'Orders', mine: 'My orders', theirs: 'Order list' }]);
  assert.deepEqual(first.overrides[0].edits.summary, { value: 'My orders', base: 'Order list' });
  const second = mergeRescan({ scanned: after, previous: first.operations, overrides: first.overrides });
  assert.deepEqual(second.report.conflicts, []);
  assert.equal(second.operations[0].summary, 'My orders');
});

test('when the code now says what you said, the edit is dropped as converged', () => {
  const before = [op('GET', '/v1/orders', { summary: 'Orders' })];
  const overrides = overridesLib.edit([], before[0], 'summary', 'Order list');
  const merged = mergeRescan({ scanned: [op('GET', '/v1/orders', { summary: 'Order list' })], previous: before, overrides });
  assert.deepEqual(merged.overrides, []);
  assert.equal(merged.report.converged.length, 1);
  assert.equal(merged.operations[0].summary, 'Order list');
});

test('custom fields are edits too, and a custom field survives when the scan has none', () => {
  const before = [op('GET', '/v1/orders')];
  const overrides = overridesLib.edit([], before[0], 'customFields.owner', 'Team Orders');
  const merged = mergeRescan({ scanned: [op('GET', '/v1/orders')], previous: before, overrides });
  assert.deepEqual(merged.operations[0].customFields, { owner: 'Team Orders' });
});

test('an operation that vanishes stays as orphaned with its edits, can come back, and can be removed', () => {
  const orders = op('GET', '/v1/orders');
  const items = op('GET', '/v1/items');
  const overrides = overridesLib.edit([], orders, 'summary', 'My orders');
  const gone = mergeRescan({ scanned: [items], previous: [orders, items], overrides });
  const orphan = gone.operations.find((o) => o.orphaned);
  assert.equal(orphan.pathTemplate, '/v1/orders');
  assert.deepEqual(gone.report.orphaned.map((o) => o.operationId), ['GET /v1/orders']);
  assert.equal(gone.overrides.length, 1);
  const again = mergeRescan({ scanned: [items], previous: gone.operations, overrides: gone.overrides });
  assert.deepEqual(again.report.orphaned, [], 'reported once');
  const back = mergeRescan({ scanned: [orders, items], previous: gone.operations, overrides: gone.overrides });
  assert.equal(back.operations.find((o) => o.pathTemplate === '/v1/orders').orphaned, undefined);
  assert.equal(back.operations.find((o) => o.pathTemplate === '/v1/orders').summary, 'My orders');
  const removed = removeOrphans(gone.operations, gone.overrides);
  assert.equal(removed.operations.length, 1);
  assert.deepEqual(removed.overrides, []);
  assert.deepEqual(removed.removed, [keyOf(orders)]);
  assert.equal(removeOrphans(gone.operations, gone.overrides, ['nothing']).operations.length, 2);
});

test('REST and GraphQL operations that share a path never swap edits, and a new operation is reported as added', () => {
  const a = gql('orders');
  const b = gql('items');
  const overrides = overridesLib.edit([], a, 'summary', 'Orders (mine)');
  const merged = mergeRescan({ scanned: [b, a, gql('customers')], previous: [a, b], overrides });
  assert.equal(merged.operations.find((o) => o.graphql.field === 'orders').summary, 'Orders (mine)');
  assert.equal(merged.operations.find((o) => o.graphql.field === 'items').summary, 'items');
  assert.deepEqual(merged.report.added.map((o) => o.operationId), ['query.customers']);
});

test('the same inputs always give the same result (stable ordering)', () => {
  const ops = [op('GET', '/b'), op('GET', '/a'), op('POST', '/a')];
  let overrides = [];
  for (const o of ops) overrides = overridesLib.edit(overrides, o, 'summary', `${o.summary}!`);
  const one = mergeRescan({ scanned: ops, previous: ops, overrides });
  const two = mergeRescan({ scanned: ops, previous: ops, overrides: [...overrides].reverse() });
  assert.deepEqual(one.overrides, two.overrides);
  assert.deepEqual(one.overrides.map((o) => o.identity), [...one.overrides.map((o) => o.identity)].sort());
});

test('a rescan of the same services keeps custom fields, keeps edited operations that vanished, and leaves other projects alone', () => {
  const { carryOver } = require('../../lib/workspace/rescan');
  const orders = op('GET', '/v1/orders', { customFields: { owner: 'Team Orders' } });
  const gone = op('GET', '/v1/legacy', { customFields: { owner: 'Nobody' } });
  const plain = op('GET', '/v1/plain');
  const other = op('GET', '/v1/other', { serviceName: 'other-service', customFields: { owner: 'Else' } });
  const previous = { operations: [orders, gone, plain, other], customFieldDefinitions: [{ key: 'owner', label: 'Owner', visible: true }] };
  const fresh = { format: 'api-explorer-snapshot', operations: [op('GET', '/v1/orders'), op('GET', '/v1/plain')] };
  const result = carryOver(fresh, previous);
  assert.equal(result.snapshot.operations.find((o) => o.pathTemplate === '/v1/orders').customFields.owner, 'Team Orders');
  assert.equal(result.snapshot.operations.find((o) => o.pathTemplate === '/v1/legacy').orphaned, true);
  assert.equal(result.snapshot.operations.some((o) => o.serviceName === 'other-service'), false, 'another project is not dragged in');
  assert.deepEqual(result.snapshot.customFieldDefinitions, previous.customFieldDefinitions);
  assert.deepEqual(result.report.orphaned.map((o) => o.operationId), ['GET /v1/legacy']);
  assert.equal(carryOver(fresh, { operations: [plain] }), null, 'nothing edited, nothing to carry');
  assert.equal(carryOver(fresh, null), null);
});
