// Locks the decisions of the request policy (lib/runPolicy.js) for ten representative requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkRun } = require('../../lib/runPolicy');
const { expectSnapshot } = require('../helpers/snapshot');

const snapshot = {
  environments: [
    { environmentId: 'dev', name: 'Development', enabled: true, production: false, baseUrl: 'https://dev.example.test' },
    { environmentId: 'prod', name: 'Production', enabled: true, production: true, baseUrl: 'https://prod.example.test' },
    { environmentId: 'off', name: 'Off', enabled: false, production: false, baseUrl: 'https://off.example.test' },
    { environmentId: 'local', name: 'Local', enabled: true, production: false, baseUrl: 'http://localhost:3000' },
  ],
};

const base = {
  method: 'GET', url: 'https://dev.example.test/api/items', headers: {}, body: null, environmentId: 'dev',
  environmentName: 'Development', token: 'fake-token-value',
};

const cases = {
  'get with token': {},
  'post without write confirmation text': { method: 'POST', body: '{}', confirmRequired: true },
  'post with the environment name typed': { method: 'POST', body: '{}', confirmRequired: true, confirmEnvironment: 'Development' },
  'production delete not confirmed': { method: 'DELETE', environmentId: 'prod', environmentName: 'Production', url: 'https://prod.example.test/api/items/1', confirmRequired: true },
  'disabled environment': { environmentId: 'off', environmentName: 'Off', url: 'https://off.example.test/api/items' },
  'wrong origin': { url: 'https://other.example.test/api/items' },
  'address with credentials': { url: 'https://user:pw@dev.example.test/api/items' },
  'plain http with token, not confirmed': { environmentId: 'local', environmentName: 'Local', url: 'http://localhost:3000/items' },
  'plain http with token, confirmed': { environmentId: 'local', environmentName: 'Local', url: 'http://localhost:3000/items', confirmInsecure: true },
  'reserved header and missing token': { headers: { Host: 'x', 'X-Note': 'a\nb' }, token: '' },
  'no-auth custom request': { noAuth: true, token: '' },
  'unsupported method': { method: 'TRACE' },
};

test('policy decisions are unchanged', () => {
  const out = {};
  for (const [name, over] of Object.entries(cases)) {
    const result = checkRun(snapshot, { ...base, ...over }, { schemaComplete: true });
    out[name] = { problems: result.problems, production: result.production };
  }
  assert.ok(Object.keys(cases).length >= 10);
  expectSnapshot('characterisation/run-policy-decisions', out);
});
