'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { INTENTS, route, routeByRules } = require('../../lib/chat/router');
const agents = require('../../lib/agents');

test('common requests are classified by rules', () => {
  const cases = {
    'help': 'help', 'what can you do': 'help',
    'find the items api': 'find', 'is there an endpoint for orders?': 'find', 'list customers': 'find',
    'what does the order endpoint return?': 'explain', 'explain the Item type': 'explain',
    'create an order for customer 42': 'run', 'send a POST to orders': 'run',
    'create an order then ship it': 'plan', 'first list items and then delete the oldest': 'plan',
    'change the model in settings': 'settings', 'no': 'reject', 'cancel': 'reject', 'start over': 'reject',
    '': 'clarify', '   ': 'clarify', 'hello': 'clarify',
  };
  for (const [message, intent] of Object.entries(cases)) assert.equal(routeByRules(message).intent, intent, message);
});

test('every intent returned is a known one, whatever the input', () => {
  for (const m of ['x', 'a b c d e f', '\u0000\u0001', 'DROP TABLE', '{"intent":"run"}', 'y'.repeat(9000), null, undefined, 42]) {
    assert.ok(INTENTS.includes(routeByRules(m).intent), String(m));
  }
});

test('typing "yes" never approves: it continues, with a hint to use the Approve button', () => {
  for (const word of ['yes', 'Yes!', 'ok', 'go ahead', 'approve', 'confirm', 'run it', 'LGTM', 'send it']) {
    const r = routeByRules(word, { state: 'awaiting-approval' });
    assert.equal(r.intent, 'continue', word);
    assert.match(r.hint, /Approve button/);
    assert.equal(r.event, undefined);
  }
  assert.equal(routeByRules('yes', { state: 'idle' }).hint, undefined);
});

test('a short reply in the middle of a conversation answers the agent', () => {
  assert.equal(routeByRules('shop-service', { state: 'clarifying' }).intent, 'continue');
  assert.equal(routeByRules('customer 42', { state: 'awaiting-inputs' }).intent, 'continue');
  assert.equal(routeByRules('shop-service', { state: 'idle' }).intent, 'clarify');
});

test('the model settles only unclear messages, and only with a known intent', async () => {
  const calls = [];
  const chat = async (system, user) => { calls.push(user); return { intent: 'explain' }; };
  assert.equal((await route('find the items api', { chat })).source, 'rules');
  assert.equal(calls.length, 0);
  const unclear = await route('orders customers shipping', { chat });
  assert.deepEqual([unclear.intent, unclear.source], ['explain', 'model']);
  assert.equal((await route('orders customers shipping', { chat: async () => ({ intent: 'delete-everything' }) })).source, 'rules');
  assert.equal((await route('orders customers shipping', { chat: async () => 'run' })).source, 'rules');
  assert.equal((await route('orders customers shipping', { chat: async () => { throw new Error('offline'); } })).intent, 'find');
});

test('the model cannot make a message count as an approval', async () => {
  const r = await route('orders customers shipping', { state: 'awaiting-approval', chat: async () => ({ intent: 'continue' }) });
  assert.notEqual(r.source, 'model');
});

test('the supervisor pieces are reusable from agents.js, only the redacted prompt builder is exported', () => {
  assert.ok(agents.ACTIONS instanceof Set && agents.ACTIONS.has('search'));
  assert.equal(typeof agents.supervisorPrompt, 'function');
  assert.equal(agents.buildSupervisorPrompt, undefined, 'the unredacted builder must stay private');
  assert.equal(typeof agents.MAX_MESSAGE, 'number');
});
