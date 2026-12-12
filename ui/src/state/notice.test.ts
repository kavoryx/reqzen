import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeDuration } from './useNotice.ts';

test('notices last at least 6 s, errors at least 12 s', () => {
  assert.equal(noticeDuration({ message: 'ok', severity: 'info' }), 6000);
  assert.equal(noticeDuration({ message: 'bad', severity: 'error' }), 12000);
});
test('long messages stay longer but never more than 30 s', () => {
  assert.equal(noticeDuration({ message: 'x'.repeat(100), severity: 'info' }), 8000);
  assert.equal(noticeDuration({ message: 'x'.repeat(5000), severity: 'error' }), 30000);
});
