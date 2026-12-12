'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assignPayloads } = require('../../lib/chat/payloadAssign');

const op = (operationId, params) => ({ operationId, params: params.map((p) => ({ in: 'body', required: true, ...p })) });
const operations = new Map([
  op('p.customer', [{ name: 'name', type: 'string' }, { name: 'email', type: 'string' }]),
  op('p.item', [{ name: 'name', type: 'string' }, { name: 'price', type: 'number' }, { name: 'sku' }]),
].map((o) => [o.operationId, o]));
const steps = [{ id: 's1', operationId: 'p.customer' }, { id: 's2', operationId: 'p.item' }];

test('a pasted payload goes to the step whose inputs its keys match', () => {
  const r = assignPayloads({ payloads: [{ name: 'Ada', email: 'ada@example.com' }, { name: 'Widget', price: 9.5, sku: 'W-1' }], steps, operations });
  assert.deepEqual(r.assignments.map((a) => [a.payloadIndex, a.stepId]), [[0, 's1'], [1, 's2']]);
  assert.deepEqual(r.assignments[1].matched, ['name', 'price', 'sku']);
  assert.deepEqual(r.ambiguous, []);
  assert.deepEqual(r.unassigned, []);
});

test('a payload that fits two steps about equally is ambiguous, so the user is asked', () => {
  const r = assignPayloads({ payloads: [{ name: 'Only a name' }], steps, operations });
  assert.equal(r.assignments.length, 0);
  assert.equal(r.ambiguous.length, 1);
  assert.deepEqual(r.ambiguous[0].candidates.map((c) => c.stepId).sort(), ['s1', 's2']);
});

test('a value of the wrong type does not count as a match', () => {
  const r = assignPayloads({ payloads: [{ name: 'W', price: 'cheap', sku: 'W-1' }], steps: [steps[1]], operations });
  assert.equal(r.assignments[0].matched.includes('price'), false);
  assert.deepEqual(r.assignments[0].matched, ['name', 'sku']);
});

test('each step takes one payload, and junk is left unassigned', () => {
  const two = assignPayloads({ payloads: [{ name: 'A', email: 'a@x.example' }, { name: 'B', email: 'b@x.example' }], steps: [steps[0]], operations });
  assert.deepEqual(two.assignments.map((a) => a.payloadIndex), [0]);
  assert.deepEqual(two.unassigned, [1]);
  const none = assignPayloads({ payloads: [{ colour: 'red' }, 'x', null, [1], {}], steps, operations });
  assert.deepEqual(none.unassigned, [0, 1, 2, 3, 4]);
  assert.deepEqual(assignPayloads({ steps, operations }), { assignments: [], ambiguous: [], unassigned: [] });
});
