const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenExpiry } = require('../lib/tokenExpiry');
const tokenTypes = require('../lib/tokenTypes');

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload) => `${b64({ alg: 'none' })}.${b64(payload)}.signature`;

test('a JWT exp claim gives the expiry in milliseconds', () => {
  assert.deepEqual(tokenExpiry(jwt({ exp: 1893456000 }), ''), { expiresAt: 1893456000000, source: 'jwt' });
});

test('expires_in from the response is added to the current time (number or numeric string)', () => {
  assert.deepEqual(tokenExpiry('opaque', '{"access_token":"x","expires_in":3600}', 1000), { expiresAt: 3601000, source: 'response' });
  assert.deepEqual(tokenExpiry('opaque', '{"expires_in":"60"}', 0), { expiresAt: 60000, source: 'response' });
});

test('missing, malformed or silly values mean unknown expiry', () => {
  for (const [token, body] of [['opaque', '{"access_token":"x"}'], ['a.b.c', 'not json'], [jwt({ exp: 'soon' }), ''], ['opaque', '{"expires_in":-5}'], ['opaque', '{"expires_in":99999999999}'], ['', undefined]]) {
    assert.equal(tokenExpiry(token, body), null, JSON.stringify([token, body]));
  }
});

test('the expiry result never contains the token', () => {
  const token = jwt({ exp: 1893456000, sub: 'secret-subject' });
  assert.ok(!JSON.stringify(tokenExpiry(token, '')).includes('secret-subject'));
});

test('token types carry environmentIds; older types load with an empty list (all environments)', () => {
  const old = tokenTypes.normalize({ version: 3, types: [{ id: 'tt:1', name: 'Old', mode: 'request', url: 'https://x.example.test/token' }] });
  assert.deepEqual(old[0].environmentIds, []);
  const next = tokenTypes.normalize({ version: 3, types: [{ id: 'tt:2', name: 'Bound', mode: 'request', url: 'https://x.example.test/token', environmentIds: ['e1', 'e1', ' e2 ', '', 5, null] }] });
  assert.deepEqual(next[0].environmentIds, ['e1', 'e2']);
  const { value } = tokenTypes.validateType({ name: 'Bound', mode: 'request', url: 'https://x.example.test/token', environmentIds: ['e1'] }, [], null);
  assert.deepEqual(value.environmentIds, ['e1']);
});
