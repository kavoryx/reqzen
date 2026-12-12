import test from 'node:test';
import assert from 'node:assert/strict';
import { nextIndex, opensMenu, place, reachable } from './model.ts';
import type { ContextMenuItem } from './model.ts';

const item = (id: string, disabled = false): ContextMenuItem => ({ id, label: id, onSelect: () => undefined, disabled });
const items = [item('a'), item('b', true), item('c'), item('d')];

test('only enabled items are reachable', () => assert.deepEqual(reachable(items), [0, 2, 3]));

test('arrows move between enabled items and wrap; Home and End jump to the ends', () => {
  assert.equal(nextIndex(items, 0, 'ArrowDown'), 2);
  assert.equal(nextIndex(items, 3, 'ArrowDown'), 0);
  assert.equal(nextIndex(items, 0, 'ArrowUp'), 3);
  assert.equal(nextIndex(items, 2, 'Home'), 0);
  assert.equal(nextIndex(items, 0, 'End'), 3);
  assert.equal(nextIndex(items, -1, 'ArrowDown'), 0);
  assert.equal(nextIndex(items, 0, 'x'), null);
  assert.equal(nextIndex([item('a', true)], 0, 'ArrowDown'), null);
});

test('the Menu key and Shift+F10 open the menu; plain F10 does not', () => {
  assert.ok(opensMenu({ key: 'ContextMenu' }));
  assert.ok(opensMenu({ key: 'F10', shiftKey: true }));
  assert.ok(!opensMenu({ key: 'F10' }));
});

test('the menu stays inside the window', () => {
  const size = { width: 200, height: 100 };
  const view = { width: 1000, height: 600 };
  assert.deepEqual(place({ x: 10, y: 10 }, size, view), { x: 10, y: 10 });
  assert.deepEqual(place({ x: 900, y: 10 }, size, view), { x: 700, y: 10 });
  assert.deepEqual(place({ x: 10, y: 590 }, size, view), { x: 10, y: 496 });
});
