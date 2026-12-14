'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractEntities, splitGoals, validateUnderstanding, understand, MAX_GOALS } = require('../../lib/chat/understander');

const kinds = (list, kind) => list.filter((e) => e.kind === kind).map((e) => e.value);

test('goals are split on then, and then, after that, followed by and semicolons', () => {
  assert.deepEqual(splitGoals('list items then create an order').map((g) => g.text), ['list items', 'create an order']);
  assert.equal(splitGoals('a thing, and then another; and a third. Then a fourth').length >= 3, true);
  assert.deepEqual(splitGoals('get the token, after that call orders').map((g) => g.id), ['g1', 'g2']);
  assert.deepEqual(splitGoals('just one thing').map((g) => g.text), ['just one thing']);
  assert.deepEqual(splitGoals('   '), []);
  assert.deepEqual(splitGoals(undefined), []);
});

test('splitting never cuts inside JSON or quotes', () => {
  const goals = splitGoals('create an order with {"note": "a, then b; c"} then ship "x; then y"');
  assert.equal(goals.length, 2);
  assert.match(goals[0].text, /\{"note": "a, then b; c"\}/);
  assert.match(goals[1].text, /"x; then y"/);
});

test('goals are capped at eight', () => {
  const text = Array.from({ length: 20 }, (_, i) => `step number ${i}`).join(' then ');
  assert.equal(splitGoals(text).length, MAX_GOALS);
});

test('ids, uuids, pairs, JSON, names, environments and versions are found without a model', () => {
  const e = extractEntities('create an order for customer 42 in the staging environment with {"qty": 2} name="Big Box" 3F2504E0-4F89-41D3-9A0C-0305E82C3301 v2.1 and order #77');
  assert.deepEqual(kinds(e, 'id'), ['42', '77']);
  assert.deepEqual(kinds(e, 'uuid'), ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']);
  assert.deepEqual(kinds(e, 'json'), [{ qty: 2 }]);
  assert.deepEqual(kinds(e, 'pair'), ['Big Box']);
  assert.deepEqual(kinds(e, 'environment'), ['staging']);
  assert.deepEqual(kinds(e, 'version'), ['2.1']);
});

test('JSON that does not parse is ignored, not repaired', () => {
  assert.deepEqual(kinds(extractEntities('send {"a": 1,} now'), 'json'), []);
  assert.deepEqual(kinds(extractEntities('send {"a": {"b": 2}} now'), 'json'), [{ a: { b: 2 } }]);
  assert.deepEqual(kinds(extractEntities('open { and never close'), 'json'), []);
});

test('quoted names do not double count with pairs, and urls are not pairs', () => {
  const e = extractEntities('call "get items" with status=active at https://example.com/x env=prod');
  assert.deepEqual(kinds(e, 'name'), ['get items']);
  assert.deepEqual(kinds(e, 'pair'), ['active']);
  assert.deepEqual(kinds(e, 'environment'), ['prod']);
});

test('hostile input is bounded and never throws', () => {
  const nasty = ['{'.repeat(5000), '"'.repeat(5000), '#1 '.repeat(5000), 'a=1 '.repeat(5000), 'x'.repeat(100000), '\u0000\u0001', null, undefined, 12];
  for (const text of nasty) {
    const start = Date.now();
    const e = extractEntities(text);
    assert.ok(e.length <= 50);
    assert.ok(Date.now() - start < 1500, 'too slow');
    splitGoals(text);
  }
});

test('validateUnderstanding accepts only the strict shape', () => {
  assert.deepEqual(validateUnderstanding({ goals: ['a', { text: 'b' }], entities: [{ kind: 'id', value: '1' }, { kind: 'bogus', value: 'x' }, 'junk'] }),
    { goals: [{ id: 'g1', text: 'a' }, { id: 'g2', text: 'b' }], entities: [{ kind: 'id', value: '1' }] });
  for (const bad of [null, [], 'x', {}, { goals: [] }, { goals: [1] }, { goals: [''] }, { goals: ['x'.repeat(501)] }, { goals: new Array(9).fill('a') }]) assert.equal(validateUnderstanding(bad), null);
});

test('understand uses rules alone without a model, and the model only when it passes validation', async () => {
  const text = 'list items then create an order for customer 42';
  const plain = await understand(text);
  assert.equal(plain.source, 'rules');
  assert.equal(plain.goals.length, 2);
  const merged = await understand(text, { chat: async () => ({ goals: ['do everything'], entities: [] }) });
  assert.equal(merged.goals.length, 2, 'a model must not merge explicit steps');
  const single = await understand('show me orders for 42', { chat: async () => ({ goals: ['list orders'], entities: [{ kind: 'id', value: '42' }, { kind: 'id', value: '999' }] }) });
  assert.deepEqual(single.goals.map((g) => g.text), ['list orders']);
  assert.equal(single.source, 'model');
  assert.equal(single.entities.some((e) => e.value === '999'), false, 'an entity not in the text is not trusted');
  assert.equal((await understand('show me orders', { chat: async () => ({ goals: 'nope' }) })).source, 'rules');
  assert.equal((await understand('show me orders', { chat: async () => { throw new Error('offline'); } })).source, 'rules');
});
