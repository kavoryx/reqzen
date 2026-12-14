'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChatService } = require('../../lib/chat/session');

const response = (schema) => ({ operation: { parameters: [], responses: { 200: { content: { 'application/json': { schema } } } } } });
const op = (operationId, httpMethod, pathTemplate, summary, extra = {}) => ({ operationId, serviceId: 'shop', serviceName: 'shop', httpMethod, pathTemplate, summary, visibility: 'PUBLIC', lifecycleStatus: 'ACTIVE', schemaComplete: true, definition: { pathParameters: [], ...response({ type: 'object', properties: { id: {}, status: {} } }) }, ...extra });
const OPS = [
  op('shop.orders.list', 'GET', '/orders', 'List orders', { definition: { pathParameters: [], ...response({ type: 'array', items: { type: 'object', properties: { id: {}, status: {} } } }) } }),
  op('shop.orders.get', 'GET', '/orders/{orderId}', 'Get one order', { definition: { pathParameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }], ...response({ type: 'object', properties: { id: {}, status: {} } }) } }),
  op('shop.orders.cancel', 'POST', '/orders/{orderId}/cancel', 'Cancel an order', { definition: { pathParameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }], ...response({ type: 'object', properties: { id: {}, status: {} } }) } }),
  op('shop.customers.list', 'GET', '/customers', 'List customers', { definition: { pathParameters: [], ...response({ type: 'array', items: { type: 'object', properties: { id: {}, name: {} } } }) } }),
];
const DEV = { environmentId: 'env-dev', name: 'Dev', baseUrl: 'https://dev.shop.example', production: false, enabled: true };
const PROD = { environmentId: 'env-prod', name: 'Production', baseUrl: 'https://shop.example', production: true, enabled: true };

function make(over = {}) {
  const sent = [];
  const events = [];
  let clock = 1_800_000_000_000;
  const service = createChatService({
    getOperations: () => OPS, getEnvironments: () => [DEV, PROD], getActiveEnvironmentId: () => 'env-dev', now: () => clock, newId: (() => { let n = 0; return () => `chat-test-${++n}0000`; })(),
    runStep: async (run) => { sent.push(run); return over.respond ? over.respond(run, sent.length) : { ok: true, status: 200, headers: {}, body: JSON.stringify(run.method === 'GET' ? [{ id: '15', status: 'open' }] : { id: '15', status: 'cancelled' }), resultClass: 'success' }; },
    emit: (id, v) => events.push(v.state), chat: over.chat || null, flowsFile: over.flowsFile,
  });
  return { service, sent, events, tick: (ms) => { clock += ms; } };
}
const view = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.session; };

test('default session IDs use independent random bytes and remain valid transcript IDs', async () => {
  const service = createChatService({ getOperations: () => [], now: () => 1 });
  const first = view(await service.start()).sessionId;
  const second = view(await service.start()).sessionId;
  assert.match(first, /^chat-[0-9a-f]{32}$/);
  assert.notEqual(first, second);
});

async function toApproval(h) {
  const s0 = view(await h.service.start());
  let s = view(await h.service.send(s0.sessionId, 'list the orders, then cancel the first one'));
  assert.equal(s.state, 'awaiting-choice');
  const goals = s.card.goals;
  for (const g of goals) s = view(await h.service.choose(s.sessionId, g.id, g.candidates[0].operationId));
  return s;
}

test('a request becomes one choice per goal, with scores, reasons and warnings, and nothing is chosen for the user', async () => {
  const h = make();
  const s0 = view(await h.service.start());
  assert.equal(s0.state, 'idle');
  assert.equal(s0.offline, true, 'no model: search and manual plan only');
  const s = view(await h.service.send(s0.sessionId, 'list the orders, then cancel the first one'));
  assert.equal(s.state, 'awaiting-choice');
  assert.equal(s.card.type, 'choice');
  assert.equal(s.card.goals.length, 2);
  for (const g of s.card.goals) {
    assert.equal(g.chosen, '');
    assert.ok(g.candidates.length >= 1);
    assert.ok(g.candidates[0].scorePct > 0 && Array.isArray(g.candidates[0].why));
  }
  assert.equal(s.card.goals[0].candidates[0].operationId, 'shop.orders.list');
  assert.equal(s.card.goals[1].candidates[0].operationId, 'shop.orders.cancel');
  assert.equal(h.sent.length, 0);
});

test('choosing both APIs proposes a binding that the user confirms; the approval card shows the exact requests and a digest', async () => {
  const h = make();
  let s = await toApproval(h);
  assert.equal(s.state, 'awaiting-inputs');
  assert.equal(s.card.type, 'inputs');
  const input = s.card.steps[1].inputs.find((i) => i.name === 'orderId');
  assert.equal(input.source, 'proposed');
  assert.match(input.expr, /steps\.s1\.response\.body\[0\]\.id/);
  assert.equal(s.card.missing.length, 1);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  assert.equal(s.state, 'awaiting-approval');
  const c = s.card;
  assert.equal(c.type, 'approval');
  assert.match(c.digest, /^[a-f0-9]{64}$/);
  assert.match(c.digestShort, /^[a-f0-9]{8}….{4}$/);
  assert.deepEqual(c.requiredConfirmations, ['s2']);
  assert.equal(c.writeCount, 1);
  assert.equal(c.defaultFocus, 'cancel', 'a write defaults focus to Cancel');
  assert.equal(c.steps[1].request.url, 'https://dev.shop.example/orders/{orderId}/cancel');
  assert.equal(c.steps[1].request.bound[0].from, 's1');
  assert.equal(h.sent.length, 0, 'nothing is sent before approval');
});

test('typing yes never approves; a wrong digest or a missing confirmation is refused and sends nothing', async () => {
  const h = make();
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  const typed = view(await h.service.send(s.sessionId, 'yes'));
  assert.equal(typed.state, 'awaiting-approval');
  assert.match(typed.messages[typed.messages.length - 1].text, /Approve button/);
  const wrong = await h.service.approve(s.sessionId, { digest: 'f'.repeat(64), confirmations: ['s2'] });
  assert.equal(wrong.ok, false);
  const none = await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: [] });
  assert.equal(none.ok, false);
  assert.match(none.problems[0], /confirmation/);
  assert.equal(h.sent.length, 0);
});

test('approving runs the plan in order through the send function, binds the real id, narrates, and keeps each step to open in the builder', async () => {
  const h = make();
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  const started = view(await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] }));
  assert.equal(started.state, 'executing');
  await h.service.idle(s.sessionId);
  const end = view(await h.service.get(s.sessionId));
  assert.equal(end.state, 'done');
  assert.deepEqual(h.sent.map((r) => `${r.method} ${r.url}`), ['GET https://dev.shop.example/orders', 'POST https://dev.shop.example/orders/15/cancel']);
  assert.equal(h.sent[0].environmentId, 'env-dev');
  assert.equal(h.sent[1].noAuth, true);
  assert.equal(end.card.type, 'result');
  assert.match(end.card.text, /All steps finished/);
  assert.deepEqual(end.card.steps.map((x) => x.status), ['ok', 'ok']);
  const opened = await h.service.openStep(s.sessionId, 's2');
  assert.equal(opened.ok, true);
  assert.deepEqual(opened.step.inputs, { orderId: '15' });
  assert.equal(opened.step.response.status, 200);
  assert.ok(h.events.includes('executing') && h.events.includes('done'), 'progress is emitted');
});

test('a failed step stops the chain and the session says so; later steps are not sent', async () => {
  const h = make({ respond: () => ({ ok: true, status: 500, headers: {}, body: '{}', resultClass: 'failed', resultReasons: ['HTTP 500'] }) });
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] });
  await h.service.idle(s.sessionId);
  const end = view(await h.service.get(s.sessionId));
  assert.equal(end.state, 'step-failed');
  assert.equal(h.sent.length, 1);
  assert.equal(end.card.steps[0].status, 'failed');
  assert.equal(end.card.steps[1].status, 'pending');
  assert.equal(end.card.canRetry, false, 'a retry would repeat earlier steps, so it is not offered');
});

test('editing an input after the approval card appears changes the digest, so the old approval cannot be used', async () => {
  const h = make();
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  const before = s.card.digest;
  s = view(await h.service.setInput(s.sessionId, 's2', 'orderId', '99'));
  assert.equal(s.state, 'awaiting-approval');
  assert.notEqual(s.card.digest, before);
  const stale = await h.service.approve(s.sessionId, { digest: before, confirmations: ['s2'] });
  assert.equal(stale.ok, false);
  assert.equal(h.sent.length, 0);
  assert.equal(view(await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] })).state, 'executing');
  await h.service.idle(s.sessionId);
  assert.equal(h.sent[1].url, 'https://dev.shop.example/orders/99/cancel');
});

test('production blocks the plan until it is allowed for production, and the card says why', async () => {
  const h = make();
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  s = view(await h.service.setEnvironment(s.sessionId, 'env-prod'));
  assert.equal(s.card.environment.production, true);
  assert.equal(s.card.typeEnvironmentName, true);
  assert.ok(s.card.blocked.length > 0 && /production/i.test(s.card.blocked.join(' ')));
  assert.equal((await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] })).ok, false);
  s = view(await h.service.setEnvironment(s.sessionId, 'env-prod', { productionOptIn: true }));
  assert.equal(s.card.blocked.length, 0);
  assert.equal(h.sent.length, 0);
});

test('help, settings and explain questions are answered without a plan or a send', async () => {
  const h = make();
  const id = view(await h.service.start()).sessionId;
  assert.match(view(await h.service.send(id, 'help')).messages.pop().text, /Typing "yes" never approves/);
  assert.match(view(await h.service.send(id, 'change the model in settings')).messages.pop().text, /Settings/);
  const explained = view(await h.service.send(id, 'what does cancel an order need?'));
  assert.match(explained.messages.pop().text, /POST \/orders\/\{orderId\}\/cancel/);
  assert.equal(explained.state, 'idle');
  assert.equal(h.sent.length, 0);
});

test('no matching API and an empty catalog ask a question instead of guessing', async () => {
  const h = make();
  const id = view(await h.service.start()).sessionId;
  const none = view(await h.service.send(id, 'book a flight to Paris'));
  assert.equal(none.state, 'clarifying');
  assert.equal(none.card.type, 'question');
  const empty = createChatService({ getOperations: () => [], getEnvironments: () => [DEV], getActiveEnvironmentId: () => 'env-dev', runStep: async () => { throw new Error('no'); } });
  const e = view(await empty.start());
  const r = view(await empty.send(e.sessionId, 'list orders'));
  assert.match(r.card.question, /no APIs/i);
});

test('cancel stops the conversation; bad ids and over-long messages are refused; sessions can be listed and removed', async () => {
  const h = make();
  const id = view(await h.service.start()).sessionId;
  assert.equal((await h.service.send(id, '   ')).ok, false);
  assert.equal((await h.service.send(id, 'x'.repeat(4001))).ok, false);
  assert.equal((await h.service.get('nope')).ok, false);
  view(await h.service.send(id, 'list the orders'));
  assert.equal(view(await h.service.cancel(id)).state, 'cancelled');
  const listed = await h.service.list();
  assert.equal(listed.sessions[0].sessionId, id);
  assert.equal((await h.service.remove(id)).ok, true);
  assert.equal((await h.service.get(id)).ok, false);
  const again = view(await h.service.send(view(await h.service.start()).sessionId, 'list the orders'));
  assert.equal(again.state, 'awaiting-choice');
});

const flowsTmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-session-flows-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return path.join(d, 'flows.json'); };

test('only an approved plan can be saved as a flow; the card offers the literal inputs as parameters', async (t) => {
  const h = make({ flowsFile: flowsTmp(t) });
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  const early = await h.service.saveFlow(s.sessionId, { name: 'Too early' });
  assert.equal(early.ok, false);
  assert.match(early.problems[0], /approved/);
  view(await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] }));
  await h.service.idle(s.sessionId);
  const end = view(await h.service.get(s.sessionId));
  assert.equal(end.card.type, 'result');
  assert.equal(end.card.canSaveFlow, true);
  assert.deepEqual(end.card.flowInputs, []);
  const saved = await h.service.saveFlow(s.sessionId, { name: 'Cancel first order' });
  assert.equal(saved.ok, true);
  assert.equal(saved.flow.steps, 2);
  assert.equal((await h.service.saveFlow(s.sessionId, { name: 'cancel first order' })).ok, false, 'a duplicate name is refused');
  const listed = await h.service.listFlows();
  assert.deepEqual(listed.flows.map((f) => f.name), ['Cancel first order']);
});

test('running a flow makes a new conversation at the approval step with a fresh digest; nothing is sent until approved', async (t) => {
  const h = make({ flowsFile: flowsTmp(t) });
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  const firstDigest = s.card.digest;
  view(await h.service.approve(s.sessionId, { digest: firstDigest, confirmations: ['s2'] }));
  await h.service.idle(s.sessionId);
  const flow = (await h.service.saveFlow(s.sessionId, { name: 'Cancel first order' })).flow;
  const sentBefore = h.sent.length;
  const run = view(await h.service.runFlow(flow.id, {}, { environmentId: 'env-dev' }));
  assert.notEqual(run.sessionId, s.sessionId);
  assert.equal(run.state, 'awaiting-approval');
  assert.equal(run.card.type, 'approval');
  assert.equal(run.card.digest, firstDigest, 'the same flow, values and environment give the same plan digest');
  assert.equal(h.sent.length, sentBefore, 'nothing is sent by starting a flow');
  const stale = await h.service.approve(run.sessionId, { digest: 'e'.repeat(64), confirmations: ['s2'] });
  assert.equal(stale.ok, false);
  const prod = view(await h.service.runFlow(flow.id, {}, { environmentId: 'env-prod' }));
  assert.notEqual(prod.card.digest, firstDigest, 'another environment is another plan and another digest');
  assert.ok(prod.card.blocked.length > 0, 'production is still blocked until it is allowed');
  view(await h.service.approve(run.sessionId, { digest: run.card.digest, confirmations: ['s2'] }));
  await h.service.idle(run.sessionId);
  assert.equal(h.sent.length, sentBefore + 2);
});

test('a flow with parameters asks for values, uses the defaults, and an edited value changes the digest', async (t) => {
  const h = make({ flowsFile: flowsTmp(t) });
  const id = view(await h.service.start()).sessionId;
  let s = view(await h.service.send(id, 'I want to cancel an order'));
  s = view(await h.service.choose(s.sessionId, s.card.goals[0].id, 'shop.orders.cancel'));
  s = view(await h.service.setInput(s.sessionId, 's1', 'orderId', '15'));
  assert.equal(s.state, 'awaiting-approval');
  view(await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s1'] }));
  await h.service.idle(s.sessionId);
  const end = view(await h.service.get(s.sessionId));
  assert.deepEqual(end.card.flowInputs, [{ stepId: 's1', input: 'orderId', value: '15' }]);
  const flow = (await h.service.saveFlow(s.sessionId, { name: 'Cancel one', parameterize: [{ stepId: 's1', input: 'orderId', label: 'Order to cancel' }] })).flow;
  assert.deepEqual(flow.parameters, [{ name: 'orderId', label: 'Order to cancel', default: '15' }]);
  const a = view(await h.service.runFlow(flow.id, {}, { environmentId: 'env-dev' }));
  const b = view(await h.service.runFlow(flow.id, { orderId: '99' }, { environmentId: 'env-dev' }));
  assert.notEqual(a.card.digest, b.card.digest);
  assert.equal(b.card.steps[0].request.url, 'https://dev.shop.example/orders/99/cancel');
  assert.equal((await h.service.runFlow('nope', {}, {})).ok, false);
});

test('a flow whose API is gone cannot run, and rename and delete work', async (t) => {
  const file = flowsTmp(t);
  const h = make({ flowsFile: file });
  let s = await toApproval(h);
  s = view(await h.service.confirmBinding(s.sessionId, 's2', 'orderId'));
  view(await h.service.approve(s.sessionId, { digest: s.card.digest, confirmations: ['s2'] }));
  await h.service.idle(s.sessionId);
  const flow = (await h.service.saveFlow(s.sessionId, { name: 'A flow' })).flow;
  assert.equal((await h.service.renameFlow(flow.id, 'Renamed')).flow.name, 'Renamed');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.flows[0].steps[0].operationId = 'shop.removed.api';
  fs.writeFileSync(file, JSON.stringify(raw));
  const gone = await h.service.runFlow(flow.id, {}, { environmentId: 'env-dev' });
  assert.equal(gone.ok, false);
  assert.match(gone.problems[0], /shop\.removed\.api/);
  assert.equal((await h.service.deleteFlow(flow.id)).ok, true);
  assert.equal((await h.service.deleteFlow(flow.id)).ok, false);
  const none = make();
  assert.equal((await none.service.listFlows()).ok, false, 'without a store the flows are reported as unavailable');
});
