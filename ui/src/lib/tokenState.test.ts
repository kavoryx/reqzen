import test from 'node:test';
import assert from 'node:assert/strict';
import { bindingKey, bindingLabel, bindingMismatch, describeToken, jwtExpiry } from './tokenState.ts';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload: unknown) => `${b64({ alg: 'none' })}.${b64(payload)}.sig`;
const now = Date.parse('2026-01-01T12:00:00Z');

test('JWT expiry: valid, missing and malformed', () => {
  assert.equal(jwtExpiry(jwt({ exp: 1893456000 })), 1893456000000);
  assert.equal(jwtExpiry(jwt({ sub: 'a' })), undefined);
  assert.equal(jwtExpiry('not-a-jwt'), undefined);
  assert.equal(jwtExpiry('a.!!!.c'), undefined);
});

test('state pill: none, ready with minutes, expiring, expired, unknown expiry', () => {
  assert.equal(describeToken({ token: '', now }).kind, 'none');
  assert.deepEqual(describeToken({ token: 'x', expiresAt: now + 42 * 60000, now }), { kind: 'ready', label: 'Ready · 42 min', detail: 'Expires in 42 min.', minutes: 42 });
  assert.equal(describeToken({ token: 'x', expiresAt: now + 3 * 60000, now }).label, 'Expiring · 3 min');
  assert.equal(describeToken({ token: 'x', expiresAt: now - 1000, now }).kind, 'expired');
  assert.deepEqual(describeToken({ token: 'x', now }), { kind: 'ready', label: 'Access token ready', detail: 'Expiry unknown.' });
  assert.equal(describeToken({ token: jwt({ exp: Math.floor((now + 10 * 60000) / 1000) }), now }).label, 'Ready · 10 min');
  assert.equal(describeToken({ token: 'x', expiresAt: now + 3 * 3600000, now }).label, 'Ready · 3 h');
});

test('the state never contains the token value', () => {
  const token = jwt({ exp: 1893456000, sub: 'very-secret' });
  assert.ok(!JSON.stringify(describeToken({ token, now })).includes('very-secret'));
});

test('environment binding: empty means all, a list must include the active environment', () => {
  assert.equal(bindingMismatch(undefined, 'e1'), false);
  assert.equal(bindingMismatch({ environmentIds: [] }, 'e1'), false);
  assert.equal(bindingMismatch({ environmentIds: ['e2'] }, 'e1'), true);
  assert.equal(bindingMismatch({ environmentIds: ['e1', 'e2'] }, 'e1'), false);
  assert.equal(bindingMismatch({ environmentIds: ['e2'] }, ''), false);
  assert.equal(bindingKey('t', 'e'), 't|e');
  assert.equal(bindingLabel({ environmentIds: [] }, {}), 'All environments');
  assert.equal(bindingLabel({ environmentIds: ['e1', 'gone'] }, { e1: 'Dev-Local' }), 'Dev-Local, Removed environment');
});
