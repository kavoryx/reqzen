'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, DEV, PROD } = require('./helpers');

const call = (s, secret, tool, args) => s.gateway.call(secret, tool, args);

test('an unknown or missing secret is refused and logged, and nothing is listed', async () => {
  const s = setup();
  try {
    s.open({ scopes: { '*': 'read' } });
    for (const secret of ['', 'x', 'a'.repeat(40), undefined, null, 42]) {
      const r = await call(s, secret, 'search_catalog', { query: 'items' });
      assert.equal(r.ok, false); assert.equal(r.code, 'E_AUTH');
    }
    const rpc = await s.server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'wrong-secret-wrong-secret-xx');
    assert.equal(rpc.error.code, -32001);
    assert.ok(s.audit.read().some((e) => e.type === 'denied'));
  } finally { s.done(); }
});

test('scope matrix: read, write and no access per service, for reads and writes', async () => {
  const s = setup();
  try {
    const a = s.open({ scopes: { 'shop-service': 'read' }, environments: ['env-dev'] });
    const b = s.open({ scopes: { 'shop-service': 'write', 'billing-api': 'read' }, environments: ['env-dev'] });
    const read = (x) => call(s, x.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-dev' });
    const write = (x) => call(s, x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'a', price: 1 }, environmentId: 'env-dev' });
    const billingRead = (x) => call(s, x.secret, 'describe_operation', { operationId: 'billing.payments.get' });
    const billingWrite = (x) => call(s, x.secret, 'invoke', { operationId: 'billing.payments.create', inputs: { orderId: '1', amount: 2 }, environmentId: 'env-dev' });
    assert.equal((await read(a)).status, 'pending-approval');
    assert.equal((await write(a)).code, 'E_SCOPE', 'read scope cannot queue a write');
    assert.equal((await billingRead(a)).code, 'E_UNKNOWN', 'a service outside the scope does not exist for the profile');
    assert.equal((await write(b)).status, 'pending-approval');
    assert.equal((await billingRead(b)).ok, true);
    assert.equal((await billingWrite(b)).code, 'E_SCOPE', 'read on billing does not allow a write there');
    const search = await call(s, a.secret, 'search_catalog', { query: 'payments' });
    assert.ok(search.results.length > 0);
    assert.ok(search.results.every((r) => !r.operationId.startsWith('billing.')), 'search shows only what the profile can see');
  } finally { s.done(); }
});

test('default profile is read-only and non-production: production is refused unless the profile lists it', async () => {
  const s = setup();
  try {
    const def = s.open({});
    assert.deepEqual(def.profile.scopes, { '*': 'read' });
    assert.equal(def.profile.environments, null);
    const list = await call(s, def.secret, 'list_environments', {});
    assert.deepEqual(list.environments.map((e) => e.environmentId), ['env-dev']);
    const toProd = await call(s, def.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-prod' });
    assert.equal(toProd.code, 'E_ENVIRONMENT');
    const listed = s.open({ environments: ['env-dev', 'env-prod'] });
    const ok = await call(s, listed.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-prod' });
    assert.equal(ok.status, 'pending-approval', 'listed production can be asked for, but still needs approval');
    assert.equal(s.sent.length, 0);
  } finally { s.done(); }
});

test('invoke never sends: it only queues, with a masked preview and a digest', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const r = await call(s, x.secret, 'invoke', { operationId: 'shop.orders.cancel', inputs: { orderId: '15' }, environmentId: 'env-dev' });
    assert.equal(r.status, 'pending-approval');
    assert.match(r.digest, /^[a-f0-9]{64}$/);
    assert.match(JSON.stringify(r.request), /orders\/15\/cancel/);
    assert.match(JSON.stringify(r.request.headers), /••••|\[REDACTED\]/);
    assert.equal(s.sent.length, 0);
    assert.equal(s.approvals.pendingCount(), 1);
    assert.match(r.note, /Nothing was sent/);
  } finally { s.done(); }
});

test('only an approval in the app sends, once, with the digest the user saw', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const q = await call(s, x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'pen', price: 3 }, environmentId: 'env-dev' });
    const done = await s.approvals.approve(q.actionId, { digest: q.digest });
    assert.equal(done.ok, true);
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0].method, 'POST');
    assert.match(s.sent[0].url, /^http:\/\/127\.0\.0\.1:9\/items$/, 'the request goes to the environment address');
    assert.equal(s.sent[0].environmentId, 'env-dev');
    const again = await s.approvals.approve(q.actionId, { digest: q.digest });
    assert.equal(again.code, 'E_DECIDED');
    assert.equal(s.sent.length, 1, 'cannot be approved twice');
    const status = await call(s, x.secret, 'check_action', { actionId: q.actionId });
    assert.equal(status.status, 'done');
    assert.doesNotMatch(JSON.stringify(status), /abcdefghijklmnop1234567890/, 'a token in the response is redacted');
  } finally { s.done(); }
});

test('digest tamper: a wrong, forged or stale digest cannot approve', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const q = await call(s, x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'pen', price: 3 }, environmentId: 'env-dev' });
    for (const digest of ['', 'nope', '0'.repeat(64), q.digest.toUpperCase(), undefined, 5]) {
      const r = await s.approvals.approve(q.actionId, { digest });
      assert.equal(r.ok, false); assert.equal(r.code, 'E_DIGEST');
    }
    assert.equal(s.sent.length, 0);
    assert.equal(s.approvals.get(q.actionId).status, 'pending');
  } finally { s.done(); }
});

test('approval timeout: an action that waits too long expires and cannot be approved', async () => {
  const clock = { t: 1_000_000_000_000 };
  const s = setup({ clock });
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const q = await call(s, x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'pen', price: 3 }, environmentId: 'env-dev' });
    clock.t += 11 * 60 * 1000;
    const r = await s.approvals.approve(q.actionId, { digest: q.digest });
    assert.equal(r.code, 'E_DECIDED');
    assert.equal(s.approvals.get(q.actionId).status, 'expired');
    assert.equal(s.sent.length, 0);
  } finally { s.done(); }
});

test('production block: a production write needs the environment name typed, and the default profile never reaches it', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' }, environments: ['env-prod'] });
    const q = await call(s, x.secret, 'invoke', { operationId: 'shop.items.create', inputs: { name: 'pen', price: 3 }, environmentId: 'env-prod' });
    assert.equal(q.status, 'pending-approval');
    const no = await s.approvals.approve(q.actionId, { digest: q.digest });
    assert.equal(no.code, 'E_ENVIRONMENT_NAME');
    const wrong = await s.approvals.approve(q.actionId, { digest: q.digest, confirmEnvironment: 'production' });
    assert.equal(wrong.code, 'E_ENVIRONMENT_NAME');
    assert.equal(s.sent.length, 0);
    const yes = await s.approvals.approve(q.actionId, { digest: q.digest, confirmEnvironment: PROD.name });
    assert.equal(yes.ok, true);
    assert.equal(s.sent.length, 1);
  } finally { s.done(); }
});

test('budgets: the step budget ends a session, and the rate limit slows calls down and recovers', async () => {
  const clock = { t: 1_000_000_000_000 };
  const s = setup({ clock });
  try {
    const x = s.open({ maxSteps: 2, ratePerMin: 5 });
    const q = () => call(s, x.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-dev' });
    assert.equal((await q()).status, 'pending-approval');
    assert.equal((await q()).status, 'pending-approval');
    assert.equal((await q()).code, 'E_BUDGET');
    assert.equal((await call(s, x.secret, 'list_environments', {})).ok, true);
    assert.equal((await call(s, x.secret, 'list_environments', {})).ok, true);
    const limited = await call(s, x.secret, 'list_environments', {});
    assert.equal(limited.code, 'E_RATE');
    clock.t += 61000;
    assert.equal((await call(s, x.secret, 'list_environments', {})).ok, true);
  } finally { s.done(); }
});

test('an expired profile stops working, and a session cannot be opened for it', async () => {
  const clock = { t: 1_000_000_000_000 };
  const s = setup({ clock });
  try {
    const x = s.open({ expiresAt: clock.t + 60000 });
    assert.equal((await call(s, x.secret, 'list_environments', {})).ok, true);
    clock.t += 61000;
    assert.equal((await call(s, x.secret, 'list_environments', {})).code, 'E_EXPIRED');
    assert.equal(s.gateway.openSession(x.profile.id).ok, false);
  } finally { s.done(); }
});

test('sessions are isolated: one session cannot read or see another session\'s actions', async () => {
  const s = setup();
  try {
    const a = s.open({}); const b = s.open({});
    const q = await call(s, a.secret, 'invoke', { operationId: 'shop.items.list', environmentId: 'env-dev' });
    assert.equal((await call(s, b.secret, 'check_action', { actionId: q.actionId })).code, 'E_UNKNOWN');
    assert.equal((await call(s, a.secret, 'check_action', { actionId: q.actionId })).status, 'pending');
  } finally { s.done(); }
});

test('input is untrusted: odd names, nested values and oversized arguments are refused', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const bad = [{ 'a b': 1 }, { name: { nested: 1 } }, { name: ['x'] }, { '__proto__': 1, 'constructor': 2 }];
    for (const inputs of bad.slice(0, 3)) assert.equal((await call(s, x.secret, 'plan_request', { operationId: 'shop.items.create', inputs, environmentId: 'env-dev' })).code, 'E_INPUT');
    const huge = await call(s, x.secret, 'search_catalog', { query: 'x'.repeat(30000) });
    assert.equal(huge.code, 'E_INPUT');
    assert.equal((await call(s, x.secret, 'no_such_tool', {})).code, 'E_TOOL');
    assert.equal((await call(s, x.secret, 'describe_operation', { operationId: '../etc/passwd' })).code, 'E_UNKNOWN');
    const traversal = await call(s, x.secret, 'plan_request', { operationId: 'shop.items.get', inputs: { itemId: '../../admin' }, environmentId: 'env-dev' });
    assert.equal(traversal.ok, true);
    assert.doesNotMatch(traversal.request.url, /\.\.\/admin/, 'a path value is encoded, not followed');
  } finally { s.done(); }
});

test('missing required inputs are reported by plan_request and block invoke', async () => {
  const s = setup();
  try {
    const x = s.open({ scopes: { '*': 'write' } });
    const plan = await call(s, x.secret, 'plan_request', { operationId: 'shop.orders.cancel', environmentId: 'env-dev' });
    assert.deepEqual(plan.missing, ['orderId']);
    assert.equal((await call(s, x.secret, 'invoke', { operationId: 'shop.orders.cancel', environmentId: 'env-dev' })).code, 'E_INPUT');
  } finally { s.done(); }
});
