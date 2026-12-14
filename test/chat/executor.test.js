'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute } = require('../../lib/chat/executor');
const { plan } = require('../../lib/chat/planner');
const { guard } = require('../../lib/chat/guardian');
const digestModule = require('../../lib/chat/digest');
const shop = require('../../eval/catalogs/shop.json');

const DEV = { environmentId: 'env-dev', name: 'Dev', production: false, enabled: true, baseUrl: 'https://dev.shop.example' };
const NOW = 1_800_000_000_000;
const make = (steps, catalog = shop) => plan({ steps, catalog, environmentId: 'env-dev', confirm: 'all' });
const chain = () => make([{ operationId: 'shop.orders.list' }, { operationId: 'shop.orders.cancel' }]);

function approvalFor(p, extra = {}, catalog = shop) {
  const g = guard(p, { catalog, environment: DEV });
  return { digest: g.digest, confirmations: g.requiredConfirmations, expiresAt: NOW + 60_000, ...extra };
}
function harness(responses, { catalog = shop } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      catalog, environment: DEV, now: () => NOW,
      buildRun: (step, op, values, env) => ({ operationId: op.operationId, method: op.method, url: `${env.baseUrl}${op.path.replace(/\{(\w+)\}/g, (_m, k) => encodeURIComponent(values[k] ?? ''))}`, values }),
      runStep: async (run) => { calls.push(run); const r = typeof responses === 'function' ? responses(run, calls.length) : responses[calls.length - 1] || { ok: true, status: 200, body: '{}' }; return r; },
    },
  };
}
const ok = (body) => ({ ok: true, status: 200, headers: {}, body: JSON.stringify(body), resultClass: 'success' });

test('an approved plan runs in order through the one send function, binding real responses into later steps', async () => {
  const p = chain();
  const h = harness([ok([{ id: '15', status: 'open' }]), ok({ id: '15', status: 'cancelled' })]);
  const r = await execute(p, approvalFor(p), h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls.map((c) => c.operationId), ['shop.orders.list', 'shop.orders.cancel']);
  assert.equal(h.calls[1].values.orderId, '15');
  assert.match(h.calls[1].url, /\/15\/cancel$|\/15/);
  assert.equal(r.steps[1].confirmed, true);
  assert.equal(r.steps[0].response.status, 200);
  assert.deepEqual(r.steps[1].inputs, { orderId: '15' }, 'inputs are kept for "open in builder"');
});

test('nothing is sent without a valid approval: none, wrong digest, plan changed after approval, expired, missing confirmation', async () => {
  const p = chain();
  const good = approvalFor(p);
  const cases = [
    ['no approval', undefined, 'E_NO_APPROVAL'],
    ['wrong digest', { ...good, digest: 'f'.repeat(64) }, 'E_DIGEST'],
    ['malformed digest', { ...good, digest: 'nope' }, 'E_DIGEST'],
    ['no expiry', { ...good, expiresAt: undefined }, 'E_EXPIRY'],
    ['expired', { ...good, expiresAt: NOW - 1 }, 'E_EXPIRED'],
    ['missing confirmation', { ...good, confirmations: [] }, 'E_CONFIRMATION'],
  ];
  for (const [name, approval, code] of cases) {
    const h = harness([]);
    const r = await execute(p, approval, h.deps);
    assert.equal(r.ok, false, name);
    assert.equal(r.code, code, name);
    assert.equal(h.calls.length, 0, `${name}: nothing sent`);
  }
  const edited = make([{ operationId: 'shop.orders.list' }, { operationId: 'shop.orders.cancel', inputs: { orderId: '99' } }]);
  const h = harness([]);
  const r = await execute(edited, good, h.deps);
  assert.equal(r.code, 'E_DIGEST', 'an approval for another plan is refused');
  assert.equal(h.calls.length, 0);
  const swapped = JSON.parse(JSON.stringify(p));
  swapped.steps[1].operationId = 'shop.orders.delete';
  assert.equal((await execute(swapped, good, harness([]).deps)).code, 'E_DIGEST', 'swapping the operation after approval is refused');
});

test('the guardian still applies at run time: production without opt-in and a changed environment are refused', async () => {
  const p = chain();
  const a = approvalFor(p);
  const h = harness([]);
  const prod = await execute(p, a, { ...h.deps, environment: { ...DEV, production: true } });
  assert.equal(prod.code, 'E_BLOCKED');
  const other = await execute(p, a, { ...h.deps, environment: { ...DEV, environmentId: 'env-other' } });
  assert.equal(other.code, 'E_BLOCKED');
  assert.equal(h.calls.length, 0);
});

test('the chain stops at the first failed, blocked or unreachable step and says where', async () => {
  const p = make([{ operationId: 'shop.orders.list' }, { operationId: 'shop.orders.cancel' }, { operationId: 'shop.customers.list' }]);
  const a = approvalFor(p);
  for (const [name, response, status] of [
    ['server error', { ok: true, status: 500, body: '{}', resultClass: 'failed', resultReasons: ['HTTP 500'] }, 'failed'],
    ['policy block', { ok: false, status: null, body: '', problems: ['Blocked by policy'], resultClass: 'policy-blocked' }, 'blocked'],
    ['network error', { ok: false, status: null, body: '', problems: ['offline'], resultClass: 'network-error' }, 'failed'],
  ]) {
    const h = harness([response]);
    const r = await execute(p, a, h.deps);
    assert.equal(r.ok, false, name);
    assert.equal(r.status, status, name);
    assert.equal(r.stoppedAt, 's1');
    assert.equal(h.calls.length, 1, `${name}: later steps were not sent`);
  }
  const thrown = harness(() => { throw new Error('socket hang up'); });
  const t = await execute(p, a, thrown.deps);
  assert.equal(t.status, 'failed');
  assert.equal(thrown.calls.length, 1);
});

test('a bound value that cannot be resolved stops the run and offers the four recovery options', async () => {
  const p = chain();
  const h = harness([ok({ unexpected: true })]);
  const r = await execute(p, approvalFor(p), h.deps);
  assert.equal(r.status, 'needs-input');
  assert.equal(r.stoppedAt, 's2');
  assert.deepEqual(r.options, ['pick-another-path', 'enter-a-value', 'skip-step', 'abort']);
  assert.equal(h.calls.length, 1);
});

test('a cancelled run stops before the next step', async () => {
  const p = chain();
  const ctl = new AbortController();
  const h = harness((run) => { ctl.abort(); return ok([{ id: '1' }]); });
  const r = await execute(p, approvalFor(p), { ...h.deps, signal: ctl.signal });
  assert.equal(r.status, 'cancelled');
  assert.equal(h.calls.length, 1);
});

test('a path value from a response cannot change which URL is called', async () => {
  const p = chain();
  for (const evil of ['../../admin', 'a/b', 'http://evil.example/x', '1?x=y', '1#frag', '%2e%2e', 'a\\b', 'x\u0000y', 'javascript:alert(1)']) {
    const h = harness([ok([{ id: evil }])]);
    const r = await execute(p, approvalFor(p), h.deps);
    assert.equal(r.status, 'blocked', JSON.stringify(evil));
    assert.equal(h.calls.length, 1, 'the unsafe value never reached a second request');
  }
});

test('a listener that throws cannot stop or change the run', async () => {
  const p = chain();
  const h = harness([ok([{ id: '15' }]), ok({ id: '15' })]);
  const r = await execute(p, approvalFor(p), { ...h.deps, onStep: () => { throw new Error('ui bug'); } });
  assert.equal(r.ok, true);
});

test('execute needs the two functions it depends on', async () => {
  await assert.rejects(() => execute(chain(), {}, { catalog: shop, environment: DEV }), TypeError);
  assert.ok(digestModule.digest(chain()));
});
