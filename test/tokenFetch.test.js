const test = require('node:test');
const assert = require('node:assert/strict');
const tokenFetch = require('../lib/tokenFetch');

const snapshot = { environments: [{ environmentId: 'e', name: 'Development', enabled: true, baseUrl: 'https://api.example.test' }], services: [] };
const env = snapshot.environments[0];
const run = (over = {}) => ({ url: 'https://api.example.test/token', method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' }, confirmWrite: true, ...over });

test('a token setup needs an API, a valid field name and JSON or an empty body', () => {
  assert.ok(tokenFetch.validateTokenSource({}).problems.includes('Choose the API that returns the token.'));
  assert.deepEqual(tokenFetch.validateTokenSource({ operationId: 'op', tokenField: '', body: '' }).value.tokenField, 'access_token');
  assert.equal(tokenFetch.validateTokenSource({ operationId: 'op', tokenField: 'data.access token' }).problems.length, 1);
  assert.equal(tokenFetch.validateTokenSource({ operationId: 'op', body: '{oops' }).problems[0], 'The request body is not valid JSON.');
  assert.deepEqual(tokenFetch.validateTokenType({ mode: 'request', url: 'http://localhost:8080/token' }).problems, []);
  assert.ok(tokenFetch.validateTokenType({ mode: 'request', url: 'ftp://localhost/token' }).problems
    .includes('Only http and https addresses can be used.'));
});

test('token calls are bound to an approved exact endpoint origin', () => {
  assert.deepEqual(tokenFetch.checkTokenRun(run(), {}, env), []);
  assert.deepEqual(tokenFetch.checkTokenRun(run({ url: 'https://login.example.test/token' }), {}, env, 'https://login.example.test'), []);
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'https://auth.example.test/token' }), {}, env)
    .some((problem) => problem.includes('not approved')));
  assert.ok(tokenFetch.checkTokenRun(run({
    url: 'http://localhost:8080/token', auth: 'basic', basic: 'Basic Y2xpZW50OnNlY3JldA==',
  }), {}, env, 'http://localhost:8080')
    .some((problem) => problem.includes('authentication')));
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'http://login.example.test/token' }), {}, env)
    .some((problem) => problem.includes('not approved')));
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'https://auth.example.test/token' }), {}, null)
    .some((p) => p.includes('Choose an environment that is turned on')));
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'ftp://api.example.test/token' }), {}, env).includes('Only http and https addresses can be used.'));
  assert.ok(tokenFetch.checkTokenRun(run({ confirmWrite: false }), {}, env).some((p) => p.includes('changes data')));
  assert.ok(tokenFetch.checkTokenRun(run(), { schemaComplete: false }, env).some((p) => p.includes('incomplete')));
});

test('a separately hosted token endpoint requires explicit approval', () => {
  assert.deepEqual(tokenFetch.checkTokenRun(run({ url: 'https://login.example.test/oauth/token' }), {}, env, 'https://login.example.test'), []);
  assert.deepEqual(tokenFetch.checkTokenRun(run({ url: 'https://login.example.test/oauth/token' }), null, null, 'https://login.example.test', true), []);
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'https://login.example.test/oauth/token' }), {}, env)
    .some((problem) => problem.includes('not approved')));
  assert.ok(tokenFetch.checkTokenRun(run({ url: 'https://other.example.test/oauth/token' }), null, null, 'https://login.example.test', true)
    .some((problem) => problem.includes('changed while')));
});

test('a manually configured token endpoint does not need a catalog', () => {
  const env = { environmentId: 'yours:auth', name: 'Authentication', enabled: true, baseUrl: 'https://login.example.test' };
  assert.deepEqual(tokenFetch.checkTokenRun(run({ url: 'https://login.example.test/oauth/token' }), null, env), []);
});

test('only a content type header is allowed on the token call, and no authorization header', () => {
  assert.ok(tokenFetch.checkTokenRun(run({ headers: { Authorization: 'Bearer x' } }), {}, env).some((p) => p.includes('Authorization')));
});

test('the token is read from the field, including a nested path and a number', () => {
  assert.deepEqual(tokenFetch.extractToken('{"access_token":"abc.def"}', 'access_token'), { ok: true, token: 'abc.def' });
  assert.deepEqual(tokenFetch.extractToken('{"data":{"token":"t1"}}', 'data.token'), { ok: true, token: 't1' });
  assert.deepEqual(tokenFetch.extractToken('{"access_token":12345}', ''), { ok: true, token: '12345' });
});

test('a response with no usable token, a line break in it, or invalid JSON is refused', () => {
  assert.match(tokenFetch.extractToken('{"other":"x"}', 'access_token').problem, /no usable "access_token"/);
  assert.equal(tokenFetch.extractToken('{"access_token":"a\\nb"}', 'access_token').ok, false);
  assert.equal(tokenFetch.extractToken('<html>', 'access_token').problem, 'The token response is not JSON.');
});

test('a Basic client credential is kept only as an Authorization value for the token call', () => {
  const basic = 'Basic Y2xpZW50OnNlY3JldA==';
  const ok = tokenFetch.validateTokenType({ mode: 'request', url: 'https://login.example.test/t', auth: 'basic', basic });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.value.basic, basic);
  assert.ok(tokenFetch.validateTokenType({ mode: 'request', url: 'https://login.example.test/t', auth: 'basic', basic: 'Bearer x' }).problems[0].includes('Basic credential'));
  // The header check still refuses Authorization typed as a plain header.
  assert.ok(tokenFetch.validateTokenType({ mode: 'request', url: 'https://login.example.test/t', headers: 'Authorization: Basic Y2xpZW50OnNlY3JldA==' }).problems.some((p) => p.includes('Authorization')));
  const base = { url: 'https://api.example.test/token', method: 'POST', body: 'grant_type=client_credentials', headers: {}, confirmWrite: true };
  assert.deepEqual(tokenFetch.checkTokenRun({ ...base, auth: 'basic', basic }, null, env), []);
  assert.ok(tokenFetch.checkTokenRun({ ...base, auth: 'basic', basic: '' }, null, env).some((p) => p.includes('Basic credential is missing')));
});
