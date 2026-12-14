'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRun, previewRequest, MASK } = require('../../lib/chat/runBuilder');

const ENV = { environmentId: 'env-dev', name: 'Dev', baseUrl: 'https://dev.example/' };
const op = { operationId: 'o', method: 'POST', path: '/orders/{orderId}/lines', schemaComplete: true, params: [
  { name: 'orderId', in: 'path', required: true }, { name: 'expand', in: 'query' }, { name: 'X-Trace', in: 'header' },
  { name: 'qty', in: 'body', type: 'integer' }, { name: 'gift', in: 'body', type: 'boolean' }, { name: 'note', in: 'body' }] };

test('values go to the path (encoded), the query, the headers and one JSON body, typed from the contract', () => {
  const run = buildRun({ operation: { operationId: 'o' }, chatOperation: op, values: { orderId: 'a b/1', expand: 'items', 'X-Trace': 't1', qty: '3', gift: 'true', note: 'hi' }, environment: ENV });
  assert.equal(run.method, 'POST');
  assert.equal(run.url, 'https://dev.example/orders/a%20b%2F1/lines?expand=items');
  assert.equal(run.headers['X-Trace'], 't1');
  assert.deepEqual(JSON.parse(run.body.value), { qty: 3, gift: true, note: 'hi' });
  assert.equal(run.body.mode, 'raw');
  assert.equal(run.environmentId, 'env-dev');
  assert.equal(run.environmentName, 'Dev');
  assert.equal(run.noAuth, true, 'no token means no Authorization header');
});

test('an empty or unset value is left out, and a request without body parameters has no body', () => {
  const run = buildRun({ operation: {}, chatOperation: op, values: { orderId: '1', expand: '', note: undefined }, environment: ENV });
  assert.equal(run.url, 'https://dev.example/orders/1/lines');
  assert.equal(run.body, undefined);
});

test('the token is passed only when asked for, and an incomplete contract is flagged for the policy check', () => {
  const withToken = buildRun({ operation: {}, chatOperation: { ...op, schemaComplete: false }, values: { orderId: '1' }, environment: ENV, token: 'tok-123', useAccessToken: true, confirmEnvironment: 'Dev', runId: 'r1' });
  assert.equal(withToken.token, 'tok-123');
  assert.equal(withToken.noAuth, undefined);
  assert.equal(withToken.acceptIncomplete, true);
  assert.equal(withToken.confirmEnvironment, 'Dev');
  assert.equal(withToken.runId, 'r1');
  assert.equal(buildRun({ operation: {}, chatOperation: op, values: { orderId: '1' }, environment: ENV, token: 'tok-123', useAccessToken: false }).token, undefined);
});

test('the preview shows the exact request with bound values as their source, and the token always masked', () => {
  const step = { id: 's2', inputs: { orderId: { source: 'binding', expr: '{{steps.s1.response.body[0].id}}', from: { stepId: 's1' }, confirmed: true }, qty: { source: 'user', value: '2' } } };
  const p = previewRequest({ chatOperation: op, step, environment: ENV, useAccessToken: true });
  assert.equal(p.method, 'POST');
  assert.equal(p.url, 'https://dev.example/orders/{orderId}/lines');
  assert.deepEqual(p.body, { qty: 2 });
  assert.equal(p.headers.Authorization, `Bearer ${MASK}`);
  assert.deepEqual(p.bound, [{ name: 'orderId', expr: '{{steps.s1.response.body[0].id}}', from: 's1', confirmed: true }]);
  assert.ok(!JSON.stringify(p).includes('tok-'), 'no token value anywhere');
});
