import test from 'node:test';
import assert from 'node:assert/strict';
import { authProblems, curlLines, EMPTY_AUTH, getRequestAuth, setRequestAuth, signingFor } from './requestAuth.ts';

test('nothing is sent for no authentication, and each kind sends only its own fields', () => {
  assert.equal(signingFor(EMPTY_AUTH), null);
  assert.deepEqual(signingFor({ ...EMPTY_AUTH, kind: 'basic', username: 'u', password: 'p' }), { type: 'basic', username: 'u', password: 'p' });
  assert.deepEqual(signingFor({ ...EMPTY_AUTH, kind: 'apikey', placement: 'query', name: 'k', value: 'v' }), { type: 'apikey', placement: 'query', name: 'k', value: 'v' });
  const aws = signingFor({ ...EMPTY_AUTH, kind: 'sigv4', accessKeyId: 'a', secretAccessKey: 's', region: 'r', service: 'x' });
  assert.deepEqual(aws, { type: 'sigv4', accessKeyId: 'a', secretAccessKey: 's', region: 'r', service: 'x' });
  assert.equal(signingFor({ ...EMPTY_AUTH, kind: 'sigv4', sessionToken: 't' })?.sessionToken, 't');
});
test('the form says what is missing', () => {
  assert.deepEqual(authProblems({ ...EMPTY_AUTH, kind: 'basic' }), ['Enter a user name.']);
  assert.deepEqual(authProblems({ ...EMPTY_AUTH, kind: 'basic', username: 'a:b' }), ['A Basic user name cannot contain a colon.']);
  assert.deepEqual(authProblems({ ...EMPTY_AUTH, kind: 'apikey', name: '' }), ['Enter the name of the key.', 'Enter the key.']);
  assert.equal(authProblems({ ...EMPTY_AUTH, kind: 'sigv4' }).length, 4);
  assert.deepEqual(authProblems(EMPTY_AUTH), []);
});
test('the cURL preview never contains a value', () => {
  const secret = 'VERY-SECRET-1234';
  for (const kind of ['basic', 'digest', 'apikey', 'sigv4'] as const) {
    const text = curlLines({ ...EMPTY_AUTH, kind, username: secret, password: secret, value: secret, secretAccessKey: secret, accessKeyId: secret, region: 'us-east-1', service: 'svc' }).join('\n');
    assert.ok(!text.includes(secret), kind);
  }
  assert.deepEqual(curlLines({ ...EMPTY_AUTH, kind: 'apikey', placement: 'query' }), []);
  assert.match(curlLines({ ...EMPTY_AUTH, kind: 'apikey', placement: 'cookie', name: 'sid' })[0], /-b 'sid=<KEY>'/);
});
test('the store keeps what was set', () => {
  setRequestAuth({ kind: 'basic', username: 'u' });
  assert.equal(getRequestAuth().username, 'u');
  setRequestAuth({ kind: 'none', username: '' });
  assert.equal(getRequestAuth().kind, 'none');
});
