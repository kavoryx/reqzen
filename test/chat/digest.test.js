'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { canonicalize, digest, verify, approvalForm } = require('../../lib/chat/digest');
const { plan } = require('../../lib/chat/planner');
const shop = require('../../eval/catalogs/shop.json');

const ENV = 'env-dev';
const base = () => plan({ steps: [{ operationId: 'shop.customers.create', inputs: { name: 'Ada', email: 'ada@example.com' } }, { operationId: 'shop.orders.create' }, { operationId: 'shop.payments.create', inputs: { amount: 5 } }], catalog: shop, environmentId: ENV, confirm: 'all' });
const clone = (x) => JSON.parse(JSON.stringify(x));

test('canonical JSON sorts keys at every level, keeps array order, and ignores whitespace and key order', () => {
  assert.equal(canonicalize({ b: 1, a: { d: [3, 1, 2], c: 'x' } }), '{"a":{"c":"x","d":[3,1,2]},"b":1}');
  assert.equal(canonicalize({ a: 1, b: 2 }), canonicalize({ b: 2, a: 1 }));
  assert.notEqual(canonicalize([1, 2]), canonicalize([2, 1]));
  assert.equal(canonicalize({ a: undefined, b: 1 }), '{"b":1}');
  assert.equal(canonicalize([undefined, 1]), '[null,1]');
  assert.equal(canonicalize({ n: -0 }), '{"n":0}');
  assert.equal(canonicalize({ s: 'é "q" \n \u2028' }), JSON.stringify({ s: 'é "q" \n \u2028' }));
  assert.equal(canonicalize({ z: null, a: true }), '{"a":true,"z":null}');
});

test('values that cannot be written the same way twice are refused, not changed', () => {
  for (const bad of [NaN, Infinity, -Infinity, () => 1, Symbol('x'), 10n]) assert.throws(() => canonicalize({ v: bad }), TypeError);
  const loop = {}; loop.self = loop;
  assert.throws(() => canonicalize(loop), /refers to itself/);
  let deep = {}; const root = deep;
  for (let i = 0; i < 40; i += 1) { deep.n = {}; deep = deep.n; }
  assert.throws(() => canonicalize(root), /too deeply/);
  const shared = { a: 1 };
  assert.equal(canonicalize({ x: shared, y: shared }), '{"x":{"a":1},"y":{"a":1}}', 'the same object used twice is not a cycle');
});

test('a digest is 64 hex characters and does not depend on key order or display-only fields', () => {
  const p = base();
  const d = digest(p, { operations: shop.operations });
  assert.match(d, /^[a-f0-9]{64}$/);
  assert.equal(digest(p, { operations: shop.operations }), d, 'stable');
  const shuffled = clone(p);
  shuffled.steps = shuffled.steps.map((s) => ({ inputs: Object.fromEntries(Object.entries(s.inputs).reverse()), dependsOn: s.dependsOn, operationId: s.operationId, id: s.id, purpose: 'changed purpose' }));
  shuffled.missing = []; shuffled.proposed = [{ x: 1 }];
  for (const s of shuffled.steps) for (const i of Object.values(s.inputs)) { i.why = ['different words']; i.score = 0.123; }
  assert.equal(digest(shuffled, { operations: shop.operations }), d, 'purpose, reasons and scores are not approved content');
  assert.equal(digest(p, { operations: new Map(shop.operations.map((o) => [o.operationId, o])) }), d, 'a Map and an array of operations are the same');
});

test('changing any input, binding, step, order, dependency, environment or API changes the digest', () => {
  const p = base();
  const d = digest(p, { operations: shop.operations });
  const changed = (mutate) => { const c = clone(p); mutate(c); return digest(c, { operations: shop.operations }); };
  const variants = {
    'a literal value': (c) => { c.steps[0].inputs.name.value = 'Adb'; },
    'a literal value type': (c) => { c.steps[2].inputs.amount.value = '5'; },
    'a binding expression': (c) => { c.steps[1].inputs.customerId.expr = '{{steps.s1.response.body.other}}'; },
    'a binding turned into a proposal': (c) => { c.steps[1].inputs.customerId.source = 'proposed'; },
    'a value source': (c) => { c.steps[0].inputs.name.source = 'default'; },
    'an added input': (c) => { c.steps[0].inputs.extra = { source: 'user', value: 'x' }; },
    'a removed input': (c) => { delete c.steps[0].inputs.email; },
    'the environment': (c) => { c.environmentId = 'env-prod'; },
    'the API of a step': (c) => { c.steps[1].operationId = 'shop.orders.cancel'; },
    'the step order': (c) => { c.steps.reverse(); },
    'a step id': (c) => { c.steps[0].id = 'x1'; },
    'a dependency': (c) => { c.steps[2].dependsOn = ['s1']; },
    'an extra step': (c) => { c.steps.push({ id: 's4', operationId: 'shop.items.list', dependsOn: [], inputs: {} }); },
    'a removed step': (c) => { c.steps.pop(); },
  };
  const seen = new Set([d]);
  for (const [name, mutate] of Object.entries(variants)) {
    const value = changed(mutate);
    assert.notEqual(value, d, name);
    assert.equal(seen.has(value), false, `${name} collides with another variant`);
    seen.add(value);
  }
});

test('the API the approval was for is part of the digest when the catalog is known', () => {
  const p = base();
  const withOps = digest(p, { operations: shop.operations });
  const moved = shop.operations.map((o) => (o.operationId === 'shop.orders.create' ? { ...o, method: 'PUT' } : o));
  assert.notEqual(digest(p, { operations: moved }), withOps, 'the method changed under the same id');
  const repathed = shop.operations.map((o) => (o.operationId === 'shop.orders.create' ? { ...o, path: '/v2/orders' } : o));
  assert.notEqual(digest(p, { operations: repathed }), withOps);
  assert.notEqual(digest(p), withOps);
  assert.deepEqual(approvalForm(p, shop.operations).steps[1].api, { protocol: 'rest', method: 'POST', path: '/orders', type: '' });
});

test('verify accepts only the exact digest, and rejects anything malformed', () => {
  const p = base();
  const d = digest(p, { operations: shop.operations });
  assert.equal(verify(p, d, { operations: shop.operations }), true);
  assert.equal(verify(p, d.toUpperCase(), { operations: shop.operations }), false);
  assert.equal(verify(p, `${d.slice(0, 63)}0`, { operations: shop.operations }), d.endsWith('0'));
  for (const bad of [undefined, null, '', 'abc', d.slice(1), `${d}0`, 5, {}, ['x']]) assert.equal(verify(p, bad, { operations: shop.operations }), false);
  const tampered = clone(p); tampered.steps[2].inputs.amount.value = 5000;
  assert.equal(verify(tampered, d, { operations: shop.operations }), false);
});

test('a plan that is not a plan has no digest', () => {
  for (const bad of [undefined, null, {}, { steps: 'x' }, 5]) assert.throws(() => digest(bad), /no plan to approve/);
});
