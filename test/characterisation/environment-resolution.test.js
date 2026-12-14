// Environment behaviour: merging built-in and user environments, overrides, ordering, variable values per environment,
// and which confirmations apply.
const test = require('node:test');
const assert = require('node:assert/strict');
const environments = require('../../lib/environments');
const variables = require('../../lib/variables');
const confirmations = require('../../lib/confirmations');
const { expectSnapshot } = require('../helpers/snapshot');

const builtIn = [
  { environmentId: 'dev', name: 'Development', production: false, enabled: true, baseUrl: 'https://dev.example.test' },
  { environmentId: 'prod', name: 'Production', production: true, enabled: true, baseUrl: 'https://prod.example.test' },
];
const yours = [{ id: 'yours:1', name: 'Lab', baseUrl: 'http://lab.example.test:8080', production: false, enabled: true }];

test('merged environments keep built-in first, apply address overrides and add the user environments', () => {
  const merged = environments.mergeEnvironments(builtIn, yours, { dev: { baseUrl: 'https://dev2.example.test' } });
  expectSnapshot('characterisation/environment-merge', merged);
});

test('ordering follows the saved ids and appends unknown ones at the end', () => {
  const merged = environments.mergeEnvironments(builtIn, yours, {});
  const ordered = environments.reorder(merged, ['yours:1', 'prod']);
  assert.deepEqual(ordered.map((e) => e.environmentId), ['yours:1', 'prod', 'dev']);
  assert.throws(() => environments.reorder(merged, ['prod', 'prod']), /duplicate/);
  assert.throws(() => environments.reorder(merged, ['nope']), /unknown/);
});

test('a variable resolves the environment value, else the general value', () => {
  const list = [{ id: 'var:1', name: 'itemId', value: 'general', byEnvironment: { dev: 'dev-value' } }, { id: 'var:2', name: 'team', value: 'blue', byEnvironment: {} }];
  assert.deepEqual(variables.valuesFor(list, 'dev'), { itemid: { name: 'itemId', value: 'dev-value' }, team: { name: 'team', value: 'blue' } });
  assert.deepEqual(variables.valuesFor(list, 'prod'), { itemid: { name: 'itemId', value: 'general' }, team: { name: 'team', value: 'blue' } });
  assert.deepEqual(variables.valuesFor([{ id: 'var:3', name: 'empty', value: '', byEnvironment: {} }], 'dev'), {});
});

test('confirmation defaults: production asks for writes, others ask for nothing, saved values win', () => {
  const rows = {};
  for (const env of environments.mergeEnvironments(builtIn, yours, {})) {
    rows[env.name] = Object.fromEntries(['GET', 'HEAD', 'POST', 'DELETE', 'TRACE'].map((m) => [m, confirmations.requiredFor({}, env, m)]));
  }
  rows['Production with saved GET=yes'] = { GET: confirmations.requiredFor({ prod: { GET: true } }, builtIn[1], 'GET') };
  expectSnapshot('characterisation/confirmation-defaults', rows);
});
