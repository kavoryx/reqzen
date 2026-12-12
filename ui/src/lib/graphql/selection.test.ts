import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, costHint, defaultSelection, filterTree, leafPaths, locksFrom, selectedLocks, selectionToFields, toggle } from './selection.ts';
import { testSchema as schema } from './testSchema.ts';

const locked = new Set(['content.customer', 'content.items']);

test('default selection opens the wrapper: row scalars plus the wrapper scalars; locked nested fields are left out', () => {
  const sel = defaultSelection(schema, 'OrderPage', locked);
  assert.deepEqual([...sel].sort(), ['content.id', 'content.status', 'content.total', 'totalElements', 'totalPages']);
});

test('without locks the default reaches depth 2 (direct object fields) and skips JSON scalars', () => {
  const sel = [...defaultSelection(schema, 'OrderPage')].sort();
  assert.ok(sel.includes('content.customer.id') && sel.includes('content.items.name'));
  assert.ok(!sel.includes('content.meta'));
  assert.deepEqual([...defaultSelection(schema, 'OrderPage', new Set(), { defaultDepth: 1 })].sort(), ['content.id', 'content.status', 'content.total', 'totalElements', 'totalPages']);
});

test('the field cap is respected', () => {
  assert.equal(defaultSelection(schema, 'OrderPage', new Set(), { maxFields: 3 }).size, 3);
});

test('tree: composite nodes, JSON leaf, cyclic types stop with a cycle node', () => {
  const tree = buildTree(schema, 'OrderPage');
  const content = tree.find((n) => n.name === 'content');
  assert.equal(content?.kind, 'composite');
  assert.equal(content?.children.find((n) => n.name === 'meta')?.kind, 'json');
  const node = buildTree(schema, 'Node');
  assert.equal(node.find((n) => n.name === 'parent')?.kind, 'cycle');
  assert.deepEqual(leafPaths(node), ['id', 'label']);
});

test('toggling a composite selects and clears all leaves below it', () => {
  const tree = buildTree(schema, 'OrderPage');
  const customer = tree.find((n) => n.name === 'content')!.children.find((n) => n.name === 'customer')!;
  const on = toggle(new Set(), customer, true);
  assert.deepEqual([...on].sort(), ['content.customer.email', 'content.customer.id', 'content.customer.name']);
  assert.equal(toggle(on, customer, false).size, 0);
});

test('selection becomes nested fields in schema order', () => {
  const tree = buildTree(schema, 'OrderPage');
  const fields = selectionToFields(tree, new Set(['totalPages', 'content.customer.name', 'content.id']));
  assert.deepEqual(fields, [{ name: 'content', composite: true, children: [{ name: 'id' }, { name: 'customer', composite: true, children: [{ name: 'name' }] }] }, { name: 'totalPages' }]);
  assert.deepEqual(selectionToFields(tree, new Set()), []);
});

test('cost hint: depth and field warnings', () => {
  assert.deepEqual(costHint(new Set(['a', 'b.c'])).warnings, []);
  assert.match(costHint(new Set(['a.b.c.d'])).warnings[0], /4 levels deep/);
  assert.match(costHint(new Set(['a', 'b', 'c']), { maxFields: 2 }).warnings[0], /More than 2 fields/);
  assert.equal(costHint(new Set(['a.b.c'])).nestedObjects, 2);
});

test('permission locks appear only for selected paths', () => {
  const locks = locksFrom([{ path: 'content.customer', permissions: ['customer:read'] }, { path: 'content.items', permissions: ['item:read'] }]);
  assert.deepEqual(selectedLocks(new Set(['content.id']), locks), []);
  assert.deepEqual(selectedLocks(new Set(['content.customer.name']), locks), [{ path: 'content.customer', permissions: ['customer:read'] }]);
});

test('tree search keeps matching fields and their parents', () => {
  const tree = buildTree(schema, 'OrderPage');
  const hit = filterTree(tree, 'email');
  assert.deepEqual(hit.map((n) => n.name), ['content']);
  assert.deepEqual(hit[0].children.map((n) => n.name), ['customer']);
  assert.equal(filterTree(tree, '').length, tree.length);
  assert.equal(filterTree(tree, 'zzz').length, 0);
});

test('unknown types and null schema give empty results, not errors', () => {
  assert.deepEqual(buildTree(null, 'X'), []);
  assert.deepEqual(buildTree(schema, 'Nope'), []);
  assert.equal(defaultSelection(null, 'X').size, 0);
});
