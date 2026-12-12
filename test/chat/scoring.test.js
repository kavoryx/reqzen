'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../lib/chat/scoring');
const health = require('../../lib/ai/health');

test('the default weights are 0.40, 0.25, 0.20 and 0.15 and add up to 1', () => {
  assert.deepEqual({ ...s.DEFAULT_WEIGHTS }, { lexical: 0.40, semantic: 0.25, structural: 0.20, rerank: 0.15 });
  assert.equal(Object.values(s.redistribute(s.DEFAULT_WEIGHTS, { semantic: true, rerank: true })).reduce((a, b) => a + b, 0), 1);
});

test('a missing part shares its weight among the others, and the AI health status uses the same rule', () => {
  assert.deepEqual(s.redistribute(s.DEFAULT_WEIGHTS, {}), { lexical: 0.6667, semantic: 0, structural: 0.3333, rerank: 0 });
  assert.deepEqual(s.redistribute(s.DEFAULT_WEIGHTS, { semantic: true }), { lexical: 0.4706, semantic: 0.2941, structural: 0.2353, rerank: 0 });
  assert.deepEqual(s.redistribute(s.DEFAULT_WEIGHTS, { rerank: true }), { lexical: 0.5333, semantic: 0, structural: 0.2667, rerank: 0.2 });
  for (const a of [{}, { semantic: true }, { rerank: true }, { semantic: true, rerank: true }]) assert.deepEqual(health.searchWeights(a), s.redistribute(s.DEFAULT_WEIGHTS, a));
  assert.deepEqual(s.redistribute({ lexical: 1, semantic: 1, structural: 1, rerank: 1 }, { semantic: true }), { lexical: 0.3333, semantic: 0.3333, structural: 0.3333, rerank: 0 });
  assert.deepEqual(s.redistribute({ lexical: 0, semantic: 0, structural: 0, rerank: 0 }, {}), { lexical: 0, semantic: 0, structural: 0, rerank: 0 });
});

test('composite uses the weights that apply and clamps to 0..1', () => {
  assert.equal(s.composite({ lexical: 1, semantic: 1, structural: 1, rerank: 1 }, s.DEFAULT_WEIGHTS), 1);
  assert.equal(s.composite({ lexical: 1, semantic: null, structural: 0, rerank: null }, s.DEFAULT_WEIGHTS), 0.6667);
  assert.equal(s.composite({ lexical: 0.5, semantic: 1, structural: 0.5, rerank: 0 }, s.DEFAULT_WEIGHTS), 0.55);
  assert.equal(s.composite({ lexical: 7, semantic: null, structural: -3, rerank: null }, s.DEFAULT_WEIGHTS), 0.6667);
  assert.equal(s.composite({ lexical: NaN, structural: NaN }, s.DEFAULT_WEIGHTS), 0);
});

test('cosine and the semantic scale behave at the edges', () => {
  assert.equal(s.cosine([1, 0], [1, 0]), 1);
  assert.equal(s.cosine([1, 0], [0, 1]), 0);
  assert.equal(s.cosine([1, 0], [-1, 0]), -1);
  for (const bad of [[[], []], [[1, 2], [1]], [[0, 0], [1, 1]], [null, [1]], [[1], 'x']]) assert.equal(s.cosine(...bad), 0);
  assert.equal(s.normalizeSemantic(0.1), 0);
  assert.equal(s.normalizeSemantic(0.5), 0.5);
  assert.equal(s.normalizeSemantic(0.95), 1);
  assert.equal(s.normalizeSemantic(NaN), 0);
});

test('verb intent separates reading from writing', () => {
  assert.deepEqual(s.verbIntent('list all items'), { kind: 'read', verb: 'list', methods: ['GET'] });
  assert.deepEqual(s.verbIntent('create an order').methods, ['POST']);
  assert.deepEqual(s.verbIntent('change the price').methods, ['PUT', 'PATCH']);
  assert.equal(s.verbIntent('orders').kind, 'none');
});

const items = { operationId: 'a', method: 'GET', path: '/items', params: [], responseFields: ['id', 'name'] };
const item = { operationId: 'b', method: 'GET', path: '/items/{itemId}', params: [{ name: 'itemId', in: 'path', required: true }], responseFields: ['id'] };
const create = { operationId: 'c', method: 'POST', path: '/items', params: [{ name: 'name', in: 'body', required: true }, { name: 'price', in: 'body', required: true }], responseFields: ['id'] };
const versionsOf = (ops) => {
  const m = new Map();
  for (const o of ops) { const v = s.versionOf(o); if (!v) continue; const k = s.resourceKey(o); const x = m.get(k) || { highest: v, set: new Set() }; if (s.compareVersions(v, x.highest) > 0) x.highest = v; x.set.add(v); m.set(k, x); }
  return new Map([...m].map(([k, x]) => [k, { highest: x.highest, count: x.set.size }]));
};
const ctx = (query, entities = [], ops = [items, item, create]) => ({ query, entities, versions: versionsOf(ops) });

test('structural score prefers the verb, shape, named inputs and required-input coverage that were asked for, with reasons', () => {
  const list = s.structuralScore(items, ctx('list all items'));
  const one = s.structuralScore(item, ctx('list all items'));
  assert.ok(list.value > one.value);
  assert.ok(list.why.includes('GET matches "list"') && list.why.includes('list of items'));
  const single = s.structuralScore(item, ctx('get item 42', [{ kind: 'id', value: '42' }]));
  assert.ok(single.value > s.structuralScore(items, ctx('get item 42', [{ kind: 'id', value: '42' }])).value);
  assert.ok(single.why.includes('single item by id'));
  const write = s.structuralScore(create, ctx('create an item with name="x" price=3', [{ kind: 'pair', name: 'name', value: 'x' }, { kind: 'pair', name: 'price', value: '3' }]));
  assert.ok(write.why.includes('POST matches "create"'));
  assert.ok(write.why.includes('accepts name, price'));
  assert.ok(write.why.includes('covers 2/2 required inputs'));
  assert.ok(write.value > s.structuralScore(create, ctx('create an item')).value);
  for (const r of [list, one, single, write]) assert.ok(r.value >= 0 && r.value <= 1);
});

test('with no evidence either way the structural signals are neutral, not punishing', () => {
  const none = s.structuralScore(items, ctx('items'));
  assert.ok(none.value > 0.4 && none.value < 0.8);
  assert.deepEqual(none.why, []);
});

test('GraphQL operations score as a verb on their type', () => {
  const q = { operationId: 'g1', protocol: 'graphql', operationType: 'query', method: 'POST', path: '/graphql', params: [], responseFields: [] };
  const m = { ...q, operationId: 'g2', operationType: 'mutation' };
  assert.ok(s.structuralScore(q, ctx('list things')).value > s.structuralScore(m, ctx('list things')).value);
  assert.ok(s.structuralScore(m, ctx('create a thing')).value > s.structuralScore(q, ctx('create a thing')).value);
  assert.ok(s.structuralScore(q, ctx('list things')).why.includes('query matches "list"'));
});

test('version rule: the highest version wins unless another is asked for', () => {
  const v1 = { operationId: 'v1', method: 'GET', path: '/v1/users', params: [], responseFields: [] };
  const v2 = { operationId: 'v2', method: 'GET', path: '/v2/users', params: [], responseFields: [] };
  const c = ctx('list users', [], [v1, v2]);
  assert.ok(s.structuralScore(v2, c).value > s.structuralScore(v1, c).value);
  assert.ok(s.structuralScore(v2, c).why.includes('highest version v2'));
  const asked = ctx('list users v1', [], [v1, v2]);
  assert.ok(s.structuralScore(v1, asked).value > s.structuralScore(v2, asked).value);
  assert.ok(s.compareVersions('2.10', '2.9') > 0 && s.compareVersions('1', '1.0') === 0);
});

test('warnings name deprecated, incomplete, permission-gated and data-changing operations', () => {
  assert.deepEqual(s.warningsFor(items), []);
  assert.deepEqual(s.warningsFor(create), ['changes data (POST)']);
  assert.deepEqual(s.warningsFor({ ...items, deprecated: true, incompleteContract: true, permissions: ['order:read'] }), ['deprecated', 'incomplete contract', 'needs permission order:read']);
  assert.deepEqual(s.warningsFor({ ...items, lifecycleStatus: 'DEPRECATED' }), ['deprecated']);
  assert.deepEqual(s.warningsFor({ protocol: 'graphql', operationType: 'mutation', method: 'POST', path: '/graphql' }), ['changes data (mutation)']);
  assert.deepEqual(s.warningsFor({ protocol: 'graphql', operationType: 'query', method: 'POST', path: '/graphql' }), []);
});

test('rerank position becomes 1 for first and falls to 1/n for last; anything else is 0', () => {
  assert.equal(s.rerankScore(0, 4), 1);
  assert.equal(s.rerankScore(3, 4), 0.25);
  for (const bad of [[-1, 4], [4, 4], [1.5, 4], [0, 0], ['a', 4]]) assert.equal(s.rerankScore(...bad), 0);
});

test('decide: preselect needs 85% and a 15-point lead, below 50% asks a question, anything else lets the user choose', () => {
  const at = (...scores) => scores.map((score, i) => ({ operationId: `op${i}`, score }));
  assert.equal(s.decide(at(0.9, 0.6)).action, 'preselect');
  assert.equal(s.decide(at(0.9, 0.8)).action, 'choose', 'a close second is not a clear lead');
  assert.equal(s.decide(at(0.84, 0.1)).action, 'choose');
  assert.equal(s.decide(at(0.85, 0.7)).action, 'preselect');
  assert.equal(s.decide(at(0.49)).action, 'clarify');
  assert.equal(s.decide(at(0.5)).action, 'choose');
  assert.equal(s.decide(at(0.9)).action, 'preselect', 'a single strong candidate');
  assert.equal(s.decide([]).action, 'clarify');
  assert.equal(s.decide(null).action, 'clarify');
  assert.equal(s.decide(at(0.7, 0.2), { clarifyBelow: 0.8 }).action, 'clarify', 'thresholds are configurable');
  assert.match(s.decide(at(0.9, 0.6)).reason, /90% with a 30-point lead/);
});
