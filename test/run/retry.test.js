'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readPolicy, isIdempotent, delayFor, retryReason, sendWithRetry, MAX_RETRIES } = require('../../lib/run/retry');

const noSleep = async () => {};
const net = (code) => Object.assign(new Error('x'), { code });

test('the policy is read safely: defaults, limits and no retries unless asked for', () => {
  assert.deepEqual(readPolicy(undefined), { timeoutMs: 30000, retries: 0, retryNonIdempotent: false });
  assert.equal(readPolicy({ timeoutMs: 5 }).timeoutMs, 1000);
  assert.equal(readPolicy({ timeoutMs: 9e9 }).timeoutMs, 120000);
  assert.equal(readPolicy({ retries: 99 }).retries, MAX_RETRIES);
  assert.equal(readPolicy({ retries: -2 }).retries, 0);
  assert.equal(readPolicy({ retries: 1.5 }).retries, 0);
  assert.equal(readPolicy({ retryNonIdempotent: 'yes' }).retryNonIdempotent, false);
});

test('which methods repeat harmlessly', () => {
  for (const m of ['GET', 'head', 'OPTIONS', 'PUT', 'DELETE']) assert.equal(isIdempotent(m), true, m);
  for (const m of ['POST', 'PATCH', 'CONNECT', '', undefined]) assert.equal(isIdempotent(m), false, String(m));
});

test('waiting grows with each try, is capped, and honours Retry-After up to the cap', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => delayFor(n)), [500, 1000, 2000, 4000, 5000]);
  assert.equal(delayFor(1, '2'), 2000);
  assert.equal(delayFor(1, '999'), 5000);
  assert.equal(delayFor(3, '1'), 2000);
  assert.equal(delayFor(1, 'soon'), 500);
});

// The retry matrix: method x outcome x opt-in.
const matrix = [
  // method, outcome, retries, optIn, expected number of tries
  ['GET', 'status503', 2, false, 3],
  ['GET', 'status200', 2, false, 1],
  ['GET', 'status404', 2, false, 1],
  ['GET', 'status500', 2, false, 1],
  ['GET', 'status429', 1, false, 2],
  ['GET', 'reset', 3, false, 4],
  ['GET', 'timeout', 1, false, 2],
  ['GET', 'policy', 3, false, 1],
  ['GET', 'cancelled', 3, false, 1],
  ['PUT', 'status502', 1, false, 2],
  ['DELETE', 'status504', 1, false, 2],
  ['POST', 'status503', 2, false, 1],
  ['POST', 'reset', 2, false, 1],
  ['PATCH', 'status503', 2, false, 1],
  ['POST', 'status503', 2, true, 3],
  ['POST', 'reset', 1, true, 2],
  ['GET', 'status503', 0, false, 1],
];
for (const [method, outcome, retries, optIn, tries] of matrix) {
  test(`retry matrix: ${method} ${outcome}, ${retries} retries${optIn ? ', opted in' : ''} -> ${tries} ${tries === 1 ? 'try' : 'tries'}`, async () => {
    let calls = 0;
    const sendOnce = async () => {
      calls += 1;
      if (outcome === 'reset') throw net('ECONNRESET');
      if (outcome === 'timeout') throw net('ETIMEDOUT');
      if (outcome === 'policy') throw new Error('The destination resolves to a blocked address.');
      if (outcome === 'cancelled') throw Object.assign(new Error('The request was cancelled.'), { cancelled: true });
      return { status: Number(outcome.slice(6)), headers: {}, body: '' };
    };
    const run = sendWithRetry(sendOnce, { method, policy: { retries, retryNonIdempotent: optIn }, sleep: noSleep });
    if (['reset', 'timeout', 'policy', 'cancelled'].includes(outcome)) await assert.rejects(run); else await run;
    assert.equal(calls, tries);
  });
}

test('a retry that works returns the good answer and lists the retries', async () => {
  const answers = [{ status: 503, headers: { 'retry-after': '1' }, body: '' }, { status: 502, headers: {}, body: '' }, { status: 200, headers: {}, body: 'ok' }];
  const waits = [];
  const { response, retries } = await sendWithRetry(async () => answers.shift(), { method: 'GET', policy: { retries: 3 }, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(response.status, 200);
  assert.deepEqual(retries, [{ attempt: 1, reason: 'status 503', waitedMs: 1000 }, { attempt: 2, reason: 'status 502', waitedMs: 1000 }]);
  assert.deepEqual(waits, [1000, 1000]);
});

test('when every try fails the last error comes out with the list of retries', async () => {
  await assert.rejects(sendWithRetry(async () => { throw net('ECONNRESET'); }, { method: 'GET', policy: { retries: 2 }, sleep: noSleep }), (error) => {
    assert.equal(error.code, 'ECONNRESET');
    assert.equal(error.retries.length, 2);
    return true;
  });
});

test('the timeout is passed to every try, and cancelling while waiting stops the retries', async () => {
  const seen = [];
  await sendWithRetry(async (timeout) => { seen.push(timeout); return seen.length < 2 ? { status: 503, headers: {}, body: '' } : { status: 200, headers: {}, body: '' }; }, { method: 'GET', policy: { retries: 1, timeoutMs: 4000 }, sleep: noSleep });
  assert.deepEqual(seen, [4000, 4000]);
  const controller = new AbortController();
  const slow = sendWithRetry(async () => ({ status: 503, headers: {}, body: '' }), { method: 'GET', policy: { retries: 3 }, signal: controller.signal });
  controller.abort();
  await assert.rejects(slow, (error) => error.cancelled === true);
});

test('retryReason ignores policy errors and cancellations', () => {
  assert.equal(retryReason({ error: new Error('blocked') }), '');
  assert.equal(retryReason({ error: Object.assign(new Error('x'), { cancelled: true, code: 'ECONNRESET' }) }), '');
  assert.equal(retryReason({ response: { status: 200 } }), '');
});
