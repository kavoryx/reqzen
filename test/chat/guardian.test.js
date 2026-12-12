'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { guard, methodOf, isDestructive, isAdministration, resolveSettings, DEFAULTS } = require('../../lib/chat/guardian');
const { plan } = require('../../lib/chat/planner');
const digestModule = require('../../lib/chat/digest');
const state = require('../../lib/chat/state');
const shop = require('../../eval/catalogs/shop.json');

const DEV = { environmentId: 'env-dev', name: 'Dev', production: false, enabled: true };
const PROD = { environmentId: 'env-dev', name: 'Production', production: true, enabled: true };
const make = (steps, extra = {}) => plan({ steps, catalog: shop, environmentId: 'env-dev', confirm: 'all', ...extra });
const check = (p, ctx = {}) => guard(p, { catalog: shop, environment: DEV, ...ctx });
const withOp = (operation) => ({ operations: [...shop.operations, operation] });
const custom = (operation, ctxEnv = DEV, extra = {}) => {
  const catalog = withOp(operation);
  const p = plan({ steps: [{ operationId: operation.operationId }], catalog, environmentId: 'env-dev', confirm: 'all' });
  return guard(p, { catalog, environment: ctxEnv, ...extra });
};

test('a read-only plan needs only the plan approval, with no per-step confirmation', () => {
  const g = check(make([{ operationId: 'shop.items.list' }, { operationId: 'shop.orders.get', inputs: { orderId: '15' } }]));
  assert.equal(g.decision, 'allow');
  assert.equal(g.requiresApproval, true, 'even a read plan is approved by the user');
  assert.deepEqual(g.requiredConfirmations, []);
  assert.match(g.digest, /^[a-f0-9]{64}$/);
  assert.ok(g.perStep.every((s) => !s.confirm && !s.dryRun && !s.risk.write));
});

test('a write needs its own confirmation and a dry-run preview; a destructive one is marked', () => {
  const g = check(make([{ operationId: 'shop.orders.create', inputs: { customerId: '7' } }, { operationId: 'shop.orders.cancel', inputs: { orderId: '15' } }]));
  assert.equal(g.decision, 'confirm');
  assert.deepEqual(g.requiredConfirmations, ['s1', 's2']);
  assert.ok(g.perStep.every((s) => s.confirm && s.dryRun));
  assert.equal(g.perStep[0].risk.destructive, false);
  assert.equal(g.perStep[1].risk.destructive, true);
  assert.ok(g.reasons.some((r) => /Step s2: Destructive/.test(r)));
});

test('only the steps that need it are confirmed, and a read inside a write plan is not', () => {
  const g = check(make([{ operationId: 'shop.items.list' }, { operationId: 'shop.orders.create', inputs: { customerId: '7' } }]));
  assert.deepEqual(g.requiredConfirmations, ['s2']);
  assert.equal(g.perStep[0].confirm, false);
});

test('GraphQL: a query is a read and a mutation is a write', () => {
  assert.equal(check(make([{ operationId: 'shop.gql.query.itemsByCategory', inputs: { categoryId: '3' } }])).decision, 'allow');
  const m = check(make([{ operationId: 'shop.gql.mutation.createOrder', inputs: { customerId: '7' } }]));
  assert.equal(m.decision, 'confirm');
  assert.deepEqual(m.requiredConfirmations, ['s1']);
});

test('production is blocked without an explicit opt-in, and with one the same rules apply', () => {
  const read = make([{ operationId: 'shop.items.list' }]);
  const blocked = check(read, { environment: PROD });
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reasons[0], /Production is production\. Allow this plan to run in production first\./);
  assert.equal(blocked.digest, '', 'a blocked plan has nothing to approve');
  assert.equal(blocked.requiresApproval, false);
  assert.equal(check(read, { environment: PROD, productionOptIn: true }).decision, 'allow');
  const write = check(make([{ operationId: 'shop.orders.create', inputs: { customerId: '7' } }]), { environment: PROD, productionOptIn: true });
  assert.equal(write.decision, 'confirm');
  assert.equal(write.perStep[0].risk.production, true);
  assert.equal(check(read, { environment: PROD, productionOptIn: 'yes' }).decision, 'block', 'only true is an opt-in');
});

test('the environment lock: it must exist, be enabled and be the one the plan was made for', () => {
  const p = make([{ operationId: 'shop.items.list' }]);
  assert.match(check(p, { environment: null }).reasons[0], /Choose an environment/);
  assert.match(check(p, { environment: { ...DEV, environmentId: 'env-other' } }).reasons[0], /made for environment env-dev, not env-other/);
  assert.match(check(p, { environment: { ...DEV, enabled: false } }).reasons[0], /turned off/);
  assert.equal(check(p, { environment: undefined }).decision, 'block');
});

test('identity and administration writes are blocked unless settings allow them; reads are confirmed with a warning', () => {
  const role = { operationId: 'iam.roles.create', method: 'POST', path: '/roles', summary: 'Create a role', params: [], responseFields: ['id'], returns: 'object' };
  const blocked = custom(role);
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reasons[0], /changes identity, access or infrastructure \("iam"\)/);
  const allowed = custom(role, DEV, { settings: { allowAdministration: true } });
  assert.equal(allowed.decision, 'confirm');
  assert.deepEqual(allowed.requiredConfirmations, ['s1']);
  assert.equal(allowed.perStep[0].dryRun, true);
  assert.ok(allowed.perStep[0].reasons.some((r) => /Identity, access or infrastructure change/.test(r)));
  const read = custom({ ...role, operationId: 'iam.roles.list', method: 'GET' });
  assert.equal(read.decision, 'confirm', 'warn and confirm, never silent');
  assert.ok(read.perStep[0].reasons.some((r) => /Reads identity/.test(r)));
  assert.equal(custom({ operationId: 'x.things.get', method: 'GET', path: '/clusters/{clusterId}', params: [{ name: 'clusterId', in: 'path', required: true, default: 'c1' }], responseFields: [] }, DEV, { settings: { administrationPatterns: ['widget'] } }).decision, 'allow', 'patterns are configurable');
  assert.equal(custom({ operationId: 'x.things.create', method: 'POST', path: '/widget', params: [], responseFields: [] }, DEV, { settings: { administrationPatterns: ['widget'] } }).decision, 'block');
});

test('an administration word inside another word does not trigger the block', () => {
  assert.equal(isAdministration({ operationId: 'shop.items.create', path: '/items', summary: 'Create an item' }, DEFAULTS.administrationPatterns), '');
  assert.equal(isAdministration({ operationId: 'x.y', path: '/administrators/{id}' }, DEFAULTS.administrationPatterns), '', 'plural not in the list is not matched by substring');
  assert.equal(isAdministration({ operationId: 'x.y', path: '/roles/{id}' }, DEFAULTS.administrationPatterns), 'roles');
  assert.equal(isAdministration({ operationId: 'x.setApiKey', path: '/x' }, DEFAULTS.administrationPatterns), '', 'api and key are separate words');
});

test('an incomplete contract needs a per-step confirmation even for a read', () => {
  const g = custom({ operationId: 'x.things.list', method: 'GET', path: '/things', params: [], responseFields: [], schemaComplete: false });
  assert.equal(g.decision, 'confirm');
  assert.ok(g.perStep[0].reasons.some((r) => /contract is incomplete/.test(r)));
  assert.equal(g.perStep[0].dryRun, false, 'a read does not need a dry run');
});

test('permissions are shown as a reason, and the environment name can be required by method', () => {
  const g = custom({ operationId: 'x.things.create', method: 'POST', path: '/things', params: [], responseFields: [], permissions: ['thing:write'] }, DEV, { requireEnvironmentName: (m) => m === 'POST' });
  assert.equal(g.perStep[0].typeEnvironmentName, true);
  assert.ok(g.perStep[0].reasons.some((r) => /Needs permission thing:write/.test(r)));
  assert.equal(custom({ operationId: 'x.things.list', method: 'GET', path: '/things', params: [], responseFields: [] }, DEV, { requireEnvironmentName: () => true }).perStep[0].typeEnvironmentName, false, 'only writes ask');
});

test('budgets: too many steps, too many writes, and too many runs a minute are blocked', () => {
  const many = make(Array.from({ length: 5 }, () => ({ operationId: 'shop.items.list' })));
  assert.equal(check(many).decision, 'allow');
  assert.match(check(many, { settings: { maxSteps: 4 } }).reasons[0], /5 steps; at most 4/);
  const writes = make([{ operationId: 'shop.customers.create', inputs: { name: 'a', email: 'b@c.example' } }, { operationId: 'shop.orders.create' }, { operationId: 'shop.payments.create', inputs: { amount: 1, orderId: 'o1' } }, { operationId: 'shop.orders.cancel', inputs: { orderId: '1' } }]);
  assert.match(check(writes).reasons.join(' '), /changes data in 4 steps; at most 3/);
  assert.equal(check(writes, { settings: { maxWrites: 4 } }).decision, 'confirm');
  const p = make([{ operationId: 'shop.items.list' }]);
  assert.match(check(p, { recentRuns: 10 }).reasons[0], /too fast \(10 in the last minute; the limit is 10\)/);
  assert.equal(check(p, { recentRuns: 9 }).decision, 'allow');
  assert.equal(check(p, { recentRuns: 'many' }).decision, 'allow', 'a count that is not a number is ignored, not trusted');
  assert.deepEqual(resolveSettings({ maxSteps: -1, maxWrites: 'x', allowAdministration: 'yes', administrationPatterns: [1] }), { maxSteps: 5, maxWrites: 3, maxRunsPerMinute: 10, allowAdministration: false, administrationPatterns: [...DEFAULTS.administrationPatterns] });
});

test('a plan that is not complete cannot be approved: nothing is guessed', () => {
  const incomplete = plan({ steps: [{ operationId: 'shop.customers.create' }, { operationId: 'shop.orders.create' }], catalog: shop, environmentId: 'env-dev' });
  assert.ok(incomplete.missing.length > 0);
  const g = check(incomplete);
  assert.equal(g.decision, 'block');
  assert.match(g.reasons.join(' '), /still missing or not confirmed/);
});

test('an unknown API, an empty plan or no plan is blocked, never allowed', () => {
  const p = make([{ operationId: 'shop.items.list' }]);
  const withGhost = { ...p, steps: [...p.steps, { id: 's2', operationId: 'shop.ghost', dependsOn: [], inputs: {} }] };
  assert.match(check(withGhost).reasons.join(' '), /not in the catalog/);
  for (const bad of [undefined, null, {}, { steps: [] }, { steps: 'x' }]) assert.equal(guard(bad, { catalog: shop, environment: DEV }).decision, 'block');
  assert.equal(guard(p, {}).decision, 'block');
  assert.equal(guard(p).decision, 'block');
});

test('method and risk helpers', () => {
  assert.equal(methodOf({ protocol: 'graphql', operationType: 'mutation' }), 'POST');
  assert.equal(methodOf({ protocol: 'graphql', operationType: 'query' }), 'GET');
  assert.equal(methodOf({ method: 'patch' }), 'PATCH');
  assert.equal(isDestructive({ method: 'DELETE', path: '/x' }), true);
  assert.equal(isDestructive({ method: 'POST', operationId: 'shop.orders.cancel', path: '/orders/{id}/cancel' }), true);
  assert.equal(isDestructive({ method: 'POST', operationId: 'shop.orders.create', path: '/orders' }), false);
  assert.equal(isDestructive({ method: 'GET', path: '/orders/cancel' }), false, 'a read is never destructive');
  assert.equal(isDestructive({ method: 'POST', destructive: true, path: '/x' }), true);
});

function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

test('property: no plan with a write is ever allowed without a per-step confirmation, and a block never leaks confirmations', () => {
  const ops = shop.operations;
  const next = rng(20261210);
  let writes = 0, plans = 0;
  for (let i = 0; i < 400; i += 1) {
    const n = 1 + Math.floor(next() * 5);
    const steps = [];
    for (let k = 0; k < n; k += 1) {
      const op = ops[Math.floor(next() * ops.length)];
      const inputs = {};
      for (const prm of op.params || []) if (prm.required) inputs[prm.name] = String(1 + Math.floor(next() * 9));
      steps.push({ operationId: op.operationId, inputs });
    }
    const p = make(steps);
    const prod = next() < 0.3;
    const g = guard(p, { catalog: shop, environment: prod ? PROD : DEV, productionOptIn: next() < 0.5 });
    plans += 1;
    const writeSteps = (p.steps || []).filter((s) => { const op = ops.find((o) => o.operationId === s.operationId); return op && !['GET', 'HEAD', 'OPTIONS'].includes(methodOf(op)); });
    if (writeSteps.length) writes += 1;
    if (g.decision === 'allow') {
      assert.equal(writeSteps.length, 0, `allowed plan contains a write: ${JSON.stringify(steps)}`);
      assert.deepEqual(g.requiredConfirmations, []);
    }
    if (g.decision === 'confirm') for (const s of writeSteps) assert.ok(g.requiredConfirmations.includes(s.id), `write ${s.id} has no confirmation`);
    if (g.decision === 'block') assert.ok(g.reasons.length > 0, 'a block always says why');
  }
  assert.ok(writes > 50 && plans === 400, `the generator must exercise writes (${writes})`);
});

test('state machine: the guardian digest and confirmations are exactly what APPROVE needs', () => {
  const p = make([{ operationId: 'shop.orders.create', inputs: { customerId: '7' } }, { operationId: 'shop.orders.cancel', inputs: { orderId: '15' } }]);
  const g = check(p);
  assert.equal(g.decision, 'confirm');
  const goals = p.steps.map((s, i) => ({ id: `g${i + 1}`, text: s.operationId }));
  const cands = Object.fromEntries(p.steps.map((s, i) => [`g${i + 1}`, [{ operationId: s.operationId }]]));
  const stepsWithGoals = p.steps.map((s, i) => ({ ...s, goalId: `g${i + 1}` }));
  const planEvent = { digest: g.digest, environmentId: p.environmentId, requiredConfirmations: g.requiredConfirmations, missing: [], steps: stepsWithGoals };
  let s = state.initialState('sess-guard-1');
  for (const e of [{ type: 'USER_MESSAGE', text: 'create then cancel' }, { type: 'UNDERSTOOD', goals }, { type: 'CANDIDATES_READY', candidates: cands }, ...goals.map((x, i) => ({ type: 'CHOOSE', goalId: x.id, operationId: p.steps[i].operationId })), { type: 'PLAN_READY', plan: planEvent }, { type: 'INPUTS_COMPLETE' }]) s = state.dispatch(s, e);
  assert.equal(s.name, 'awaiting-approval');
  assert.throws(() => state.dispatch(s, { type: 'APPROVE', digest: g.digest, confirmations: [] }), /needs its own confirmation/);
  assert.throws(() => state.dispatch(s, { type: 'APPROVE', digest: g.digest, confirmations: ['s1'] }), /needs its own confirmation/);
  const changed = make([{ operationId: 'shop.orders.create', inputs: { customerId: '8' } }, { operationId: 'shop.orders.cancel', inputs: { orderId: '15' } }]);
  const other = check(changed).digest;
  assert.notEqual(other, g.digest, 'a changed input changes the digest');
  assert.throws(() => state.dispatch(s, { type: 'APPROVE', digest: other, confirmations: g.requiredConfirmations }), state.IllegalTransitionError);
  assert.equal(state.dispatch(s, { type: 'APPROVE', digest: g.digest, confirmations: g.requiredConfirmations }).name, 'executing');
});
