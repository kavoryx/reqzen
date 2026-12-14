import test from 'node:test';
import assert from 'node:assert/strict';
import { resultError, requestResultFailed } from './results.ts';

test('resultError reads problems, a single problem, or a failed flag', () => {
  assert.equal(resultError({ problems: ['One.', 'Two.'] }), 'One. Two.');
  assert.equal(resultError({ problem: 'Bad.' }), 'Bad.');
  assert.equal(resultError({ ok: false }), 'The action could not be completed.');
  assert.equal(resultError({ ok: true }), null);
  assert.equal(resultError(null), null);
  assert.equal(resultError({ problems: [1, 'x'] }), 'x');
});

test('requestResultFailed counts error messages and HTTP errors', () => {
  assert.equal(requestResultFailed({ status: 200 }), false);
  assert.equal(requestResultFailed({ status: 404 }), true);
  assert.equal(requestResultFailed({ problems: ['x'] }), true);
  assert.equal(requestResultFailed(undefined), false);
});
