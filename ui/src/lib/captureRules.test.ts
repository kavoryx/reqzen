import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRule, emptyRuleDraft, ruleInput, type CaptureRule } from './captureRules.ts';

test('a body rule sends the path and pattern, a header rule the header, a status rule neither', () => {
  const body = ruleInput({ ...emptyRuleDraft(), name: ' orderId ', path: ' data.id ' }, 'op-1');
  assert.deepEqual(body, { name: 'orderId', source: 'body', scope: 'run', secret: false, operationId: 'op-1', path: 'data.id', regex: '' });
  const header = ruleInput({ ...emptyRuleDraft(), name: 'where', source: 'header', header: 'Location', regex: '/(\\d+)' }, 'op-1');
  assert.equal(header.header, 'Location');
  assert.equal('path' in header, false);
  const status = ruleInput({ ...emptyRuleDraft(), name: 'code', source: 'status' }, 'op-1');
  assert.equal('path' in status, false);
  assert.equal('header' in status, false);
});

test('a rule is described in one plain sentence', () => {
  const rule: CaptureRule = { id: 'c', name: 'orderId', source: 'body', path: 'data.id', scope: 'environment', secret: true, operationId: 'op' };
  assert.equal(describeRule(rule), 'from body path data.id; kept for this environment; secret');
  assert.equal(describeRule({ ...rule, source: 'status', secret: false, scope: 'run' }), 'from the status code; kept for this session');
});
