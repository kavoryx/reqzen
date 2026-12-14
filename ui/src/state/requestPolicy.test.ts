import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_POLICY, getRequestPolicy, normalisePolicy, policyFields, setRequestPolicy } from './requestPolicy.ts';

test('choices are kept inside their limits', () => {
  assert.deepEqual(normalisePolicy({ timeoutSeconds: 0, retries: 9 }), { timeoutSeconds: 1, retries: 3, retryNonIdempotent: false });
  assert.deepEqual(normalisePolicy({ timeoutSeconds: 500, retries: -1 }), { timeoutSeconds: 120, retries: 0, retryNonIdempotent: false });
  assert.equal(normalisePolicy({ timeoutSeconds: Number.NaN }).timeoutSeconds, 30);
  assert.equal(normalisePolicy({ retryNonIdempotent: 'yes' as unknown as boolean }).retryNonIdempotent, false);
});

test('nothing extra is sent when the choices are the defaults', () => {
  assert.deepEqual(policyFields(DEFAULT_POLICY), {});
  assert.deepEqual(policyFields({ timeoutSeconds: 10, retries: 2, retryNonIdempotent: true }), { timeoutMs: 10000, retries: 2, retryNonIdempotent: true });
  assert.deepEqual(policyFields({ timeoutSeconds: 30, retries: 0, retryNonIdempotent: true }), {});
});

test('setting a choice updates what the send code reads', () => {
  setRequestPolicy({ retries: 2 });
  assert.equal(getRequestPolicy().retries, 2);
  setRequestPolicy(DEFAULT_POLICY);
  assert.equal(getRequestPolicy().retries, 0);
});
