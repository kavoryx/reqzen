import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRecent, relativeTime } from './recent.ts';

const now = Date.parse('2026-01-10T12:00:00Z');
test('relativeTime picks the largest whole unit and pluralises', () => {
  assert.equal(relativeTime('2026-01-10T11:59:40Z', now), 'just now');
  assert.equal(relativeTime('2026-01-10T11:58:00Z', now), '2 minutes ago');
  assert.equal(relativeTime('2026-01-10T11:00:00Z', now), '1 hour ago');
  assert.equal(relativeTime('2026-01-08T12:00:00Z', now), '2 days ago');
  assert.equal(relativeTime('2025-10-10T12:00:00Z', now), '3 months ago');
});
test('relativeTime returns nothing for missing or invalid dates', () => {
  assert.equal(relativeTime(undefined, now), '');
  assert.equal(relativeTime('not a date', now), '');
});
test('describeRecent joins what is known and omits the rest', () => {
  assert.deepEqual(describeRecent({ operationCount: 8, serviceCount: 1, createdAt: '2026-01-10T10:00:00Z', environmentName: 'Dev-Local', now }),
    { summary: '8 APIs · 1 service', activity: 'Added 2 hours ago · Dev-Local' });
  assert.deepEqual(describeRecent({ operationCount: 3 }), { summary: '3 APIs', activity: '' });
  assert.deepEqual(describeRecent({}), { summary: '', activity: '' });
});
