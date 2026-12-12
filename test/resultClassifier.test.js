const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyResult } = require('../lib/resultClassifier');

const gql = (body, status = 200) => ({ protocol: 'graphql', status, body: typeof body === 'string' ? body : JSON.stringify(body) });
const cases = [
  ['REST 200', { status: 200 }, 'success'],
  ['REST 201', { status: 201 }, 'success'],
  ['REST 204', { status: 204 }, 'success'],
  ['REST 301 not followed', { status: 301 }, 'success'],
  ['REST 400', { status: 400 }, 'failed'],
  ['REST 401', { status: 401 }, 'failed'],
  ['REST 404', { status: 404 }, 'failed'],
  ['REST 500', { status: 500 }, 'failed'],
  ['REST 200 with errors field stays success', { status: 200, body: '{"errors":["x"]}' }, 'success'],
  ['GraphQL data only', gql({ data: { a: 1 } }), 'success'],
  ['GraphQL data and empty errors', gql({ data: { a: 1 }, errors: [] }), 'success'],
  ['GraphQL null field, no errors', gql({ data: { a: null } }), 'failed'],
  ['GraphQL errors, no data', gql({ errors: [{ message: 'bad' }] }), 'failed'],
  ['GraphQL errors, null data', gql({ data: null, errors: [{ message: 'bad' }] }), 'failed'],
  ['GraphQL data with errors is partial', gql({ data: { a: 1, b: null }, errors: [{ message: 'b failed' }] }), 'partial'],
  ['GraphQL empty data object with errors', gql({ data: {}, errors: [{ message: 'e' }] }), 'failed'],
  ['GraphQL non-JSON body', gql('<html>'), 'failed'],
  ['GraphQL 401', gql({ errors: [{ message: 'no auth' }] }, 401), 'failed'],
  ['GraphQL 500 text', gql('oops', 500), 'failed'],
  ['timeout', { error: { kind: 'network', message: 'The request timed out.' } }, 'network-error'],
  ['dns failure string', { error: 'getaddrinfo ENOTFOUND' }, 'network-error'],
  ['no status', {}, 'network-error'],
  ['policy block', { error: { kind: 'policy', message: 'Blocked by policy.' } }, 'policy-blocked'],
  ['validation block', { error: { kind: 'validation', message: 'Body invalid.' } }, 'policy-blocked'],
];
for (const [name, input, expected] of cases) {
  test(`classifies: ${name}`, () => assert.equal(classifyResult(input).class, expected));
}

test('reasons: truncated, limited and redacted', () => {
  const long = 'x'.repeat(500);
  const r = classifyResult(gql({ data: null, errors: [{ message: long }, { message: 'b' }, { message: 'c' }, { message: 'd' }] }));
  assert.equal(r.reasons.length, 3);
  assert.ok(r.reasons[0].length <= 200);
  const leaked = classifyResult(gql({ errors: [{ message: 'failed with Authorization: Bearer abcdef1234567890abcdef' }] }));
  assert.ok(!leaked.reasons.join(' ').includes('abcdef1234567890abcdef'));
});

test('partial keeps the error messages as reasons', () => {
  assert.deepEqual(classifyResult(gql({ data: { a: 1 }, errors: [{ message: 'one' }] })).reasons, ['one']);
});

test('always returns a known class and a reasons array', () => {
  for (const input of [undefined, null, {}, { status: NaN }, { status: 'x' }]) {
    const r = classifyResult(input || undefined);
    assert.ok(['success', 'partial', 'failed', 'policy-blocked', 'network-error'].includes(r.class));
    assert.ok(Array.isArray(r.reasons));
  }
});
