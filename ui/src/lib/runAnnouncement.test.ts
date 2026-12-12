import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRunResult } from './runAnnouncement.ts';

test('a result is announced by outcome and timing only', () => {
  assert.equal(describeRunResult({ status: 200, durationMs: 41.6 }), 'Request succeeded, status 200 in 42 milliseconds.');
  assert.equal(describeRunResult({ status: 302 }), 'Request redirected, status 302.');
  assert.equal(describeRunResult({ status: 404, durationMs: 9 }), 'Request was refused by the server, status 404 in 9 milliseconds.');
  assert.equal(describeRunResult({ status: 503, durationMs: 9 }), 'Request failed on the server, status 503 in 9 milliseconds.');
  assert.equal(describeRunResult({ ok: false, status: null, durationMs: 12 }), 'Request did not complete in 12 milliseconds. Details are in the response panel.');
  assert.equal(describeRunResult({ cancelled: true }), 'Request cancelled.');
});

test('nothing is announced for a restored result, nothing at all, or something that is not a result', () => {
  for (const value of [null, undefined, 5, 'x', {}, { restored: true, status: 200 }, { status: 99 }, { status: 600 }]) assert.equal(describeRunResult(value), '', JSON.stringify(value));
});

test('no part of the response can reach the announcement', () => {
  const text = describeRunResult({ status: 200, durationMs: 5, body: 'secret-body', headers: { authorization: 'Bearer abc' }, problems: ['https://internal.example/x'], url: 'https://internal.example' });
  assert.doesNotMatch(text, /secret|Bearer|internal|https?:/);
});
