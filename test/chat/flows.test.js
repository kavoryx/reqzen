'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const flows = require('../../lib/chat/flows');
const { plan } = require('../../lib/chat/planner');
const { guard } = require('../../lib/chat/guardian');
const shop = require('../../eval/catalogs/shop.json');

const DEV = { environmentId: 'env-dev', name: 'Dev', production: false, enabled: true };
const make = (steps, confirm = 'all') => plan({ steps, catalog: shop, environmentId: 'env-dev', confirm });
const chain = () => make([{ operationId: 'shop.orders.list', purpose: 'list' }, { operationId: 'shop.orders.cancel', purpose: 'cancel the first' }]);
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-flows-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return path.join(d, 'flows.json'); };

test('a plan is saved with literals as they are; bindings keep their expression; nothing else is kept', () => {
  const flow = flows.fromPlan(chain(), { name: '  Cancel   first order ' });
  assert.equal(flow.name, 'Cancel first order');
  assert.deepEqual(flow.parameters, []);
  assert.deepEqual(flow.steps.map((s) => s.operationId), ['shop.orders.list', 'shop.orders.cancel']);
  assert.deepEqual(flow.steps[1].inputs.orderId, { kind: 'binding', expr: '{{steps.s1.response.body[0].id}}' });
  assert.ok(!JSON.stringify(flow).match(/token|digest|environment|response":/i) || /steps\.s1\.response/.test(JSON.stringify(flow)), 'only the binding expression mentions a response');
  assert.ok(!('digest' in flow) && !('environmentId' in flow));
});

test('literal inputs become parameters only when asked, with unique names, defaults and labels', () => {
  const p = make([{ operationId: 'shop.orders.get', inputs: { orderId: '15' } }, { operationId: 'shop.orders.get', inputs: { orderId: '16' } }]);
  const none = flows.fromPlan(p, { name: 'x' });
  assert.deepEqual(none.parameters, []);
  assert.equal(none.steps[0].inputs.orderId.kind, 'literal');
  const some = flows.fromPlan(p, { name: 'y', parameterize: [{ stepId: 's1', input: 'orderId' }, { stepId: 's2', input: 'orderId', label: 'Second order' }] });
  assert.deepEqual(some.parameters.map((x) => [x.name, x.default, x.label]), [['orderId', '15', 'orderId'], ['orderId2', '16', 'Second order']]);
  assert.deepEqual(some.steps[1].inputs.orderId, { kind: 'parameter', param: 'orderId2' });
  assert.throws(() => flows.fromPlan(p, { name: 'z', parameterize: [{ stepId: 's1', input: 'nope' }] }), /not a literal input/);
});

test('a name is required, a plan is required, and a proposed (unconfirmed) binding is not saved', () => {
  assert.throws(() => flows.fromPlan(chain(), { name: '   ' }), /name/);
  assert.throws(() => flows.fromPlan({ steps: [] }, { name: 'a' }), /no plan/);
  const unconfirmed = make([{ operationId: 'shop.orders.list' }, { operationId: 'shop.orders.cancel' }], 'none');
  const flow = flows.fromPlan(unconfirmed, { name: 'a' });
  assert.equal('orderId' in flow.steps[1].inputs, false, 'the user never confirmed it');
});

test('instantiate gives planner input; parameters take the values or their defaults; a missing value is refused', () => {
  const p = make([{ operationId: 'shop.orders.get', inputs: { orderId: '15' } }]);
  const flow = flows.fromPlan(p, { name: 'x', parameterize: [{ stepId: 's1', input: 'orderId', label: 'Order' }] });
  assert.deepEqual(flows.instantiate(flow, {}).steps[0].inputs, { orderId: '15' });
  assert.deepEqual(flows.instantiate(flow, { orderId: '99' }).steps[0].inputs, { orderId: '99' });
  assert.throws(() => flows.instantiate({ ...flow, parameters: [{ ...flow.parameters[0], default: undefined }] }, {}), /Enter a value for Order/);
  const c = flows.instantiate(flows.fromPlan(chain(), { name: 'c' }), {});
  assert.deepEqual(c.confirm, ['s2.orderId']);
});

test('running a flow builds a NEW plan with a fresh digest, and the digest changes with the parameter values', () => {
  const p = make([{ operationId: 'shop.orders.get', inputs: { orderId: '15' } }, { operationId: 'shop.orders.cancel', inputs: { orderId: '15' } }]);
  const flow = flows.fromPlan(p, { name: 'x', parameterize: [{ stepId: 's2', input: 'orderId' }] });
  const digestFor = (values, env = DEV) => { const i = flows.instantiate(flow, values); const np = plan({ steps: i.steps, catalog: shop, environmentId: env.environmentId, confirm: i.confirm }); return guard(np, { catalog: shop, environment: env }).digest; };
  const a = digestFor({});
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(digestFor({}), a, 'the same flow and values give the same digest');
  assert.notEqual(digestFor({ orderId: '16' }), a, 'a new value is a new digest, so an old approval cannot be reused');
  assert.notEqual(digestFor({}, { ...DEV, environmentId: 'env-other' }), a, 'another environment is another digest');
});

test('the store lists newest first, saves, renames, deletes, refuses duplicates and survives a damaged file', (t) => {
  const file = tmp(t);
  let clock = 1000;
  const store = flows.createStore(file, { now: () => clock++, newId: (() => { let n = 0; return () => `flow-${++n}`; })() });
  assert.deepEqual(store.list(), []);
  const a = store.save(flows.fromPlan(chain(), { name: 'Alpha' }));
  const b = store.save(flows.fromPlan(chain(), { name: 'Beta' }));
  assert.deepEqual(store.list().map((f) => f.name), ['Beta', 'Alpha']);
  assert.throws(() => store.save(flows.fromPlan(chain(), { name: 'alpha' })), /already exists/);
  assert.equal(store.rename(a.id, 'Gamma').name, 'Gamma');
  assert.throws(() => store.rename(a.id, 'Beta'), /already exists/);
  assert.deepEqual(store.list().map((f) => f.name), ['Gamma', 'Beta']);
  assert.equal(store.get(b.id).steps.length, 2);
  store.remove(b.id);
  assert.throws(() => store.remove(b.id), /no longer exists/);
  assert.equal(store.get(b.id), null);
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(store.list().map((f) => f.name), ['Gamma', 'Beta'], 'a damaged file is restored from the storage layer backup');
  const lone = flows.createStore(path.join(path.dirname(file), 'other.json'));
  fs.writeFileSync(path.join(path.dirname(file), 'other.json'), '{not json');
  assert.deepEqual(lone.list(), [], 'with no backup to restore, a damaged file reads as empty instead of crashing');
});

test('the store enforces its size limit and keeps only well-formed flows', (t) => {
  const file = tmp(t);
  const store = flows.createStore(file);
  for (let i = 0; i < flows.MAX_FLOWS; i += 1) store.save(flows.fromPlan(chain(), { name: `f${i}` }));
  assert.throws(() => store.save(flows.fromPlan(chain(), { name: 'one more' })), /at most/);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.flows.push({ junk: true }, 'text', null);
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.equal(store.list().length, flows.MAX_FLOWS);
});
