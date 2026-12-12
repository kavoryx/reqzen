// Locks the on-disk JSON structure (keys and types, not values) of every persisted store, so migrations can be verified.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expectSnapshot, shapeOf } = require('../helpers/snapshot');
const preferences = require('../../lib/preferences');
const tokenTypes = require('../../lib/tokenTypes');
const variables = require('../../lib/variables');
const customRequests = require('../../lib/customRequests');
const library = require('../../lib/library');
const confirmations = require('../../lib/confirmations');
const environments = require('../../lib/environments');
const responseMappings = require('../../lib/responseMappings');
const requestHistory = require('../../lib/requestHistory');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shape-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const operation = {
  operationId: 'op-1', serviceName: 'shop-service', contractVersion: 'v1', httpMethod: 'GET', pathTemplate: '/shop/v1/items',
  summary: 'List items', contextPath: '/api', defaultBaseUrl: '',
};

test('preferences file shape', (t) => {
  const file = path.join(tmp(t), 'preferences.json');
  preferences.save(file, preferences.DEFAULTS);
  expectSnapshot('characterisation/shape-preferences', shapeOf(read(file)));
});

test('environments, order and overrides file shapes', (t) => {
  const dir = tmp(t);
  const check = environments.validate({ name: 'Lab', baseUrl: 'http://lab.example.test:8080', production: false }, [], null);
  assert.deepEqual(check.problems, []);
  environments.save(path.join(dir, 'environments.json'), [{ id: environments.newId(), ...check.value }]);
  environments.saveOrder(path.join(dir, 'order.json'), ['yours:1', 'yours:2']);
  environments.saveOverrides(path.join(dir, 'overrides.json'), { 'env-1': { baseUrl: 'https://dev.example.test' } });
  expectSnapshot('characterisation/shape-environments', {
    environments: shapeOf(read(path.join(dir, 'environments.json'))),
    order: shapeOf(read(path.join(dir, 'order.json'))),
    overrides: shapeOf(read(path.join(dir, 'overrides.json'))),
  });
});

test('token types file shape', (t) => {
  const file = path.join(tmp(t), 'token-types.json');
  const list = tokenTypes.normalize({ version: 2, environments: { a: { types: [{ id: 'tt:a', name: 'User', operationId: 'op-u', tokenField: 'access_token', body: '' }] } } });
  tokenTypes.save(file, list);
  expectSnapshot('characterisation/shape-token-types', shapeOf(read(file)));
});

test('variables file shape', (t) => {
  const file = path.join(tmp(t), 'variables.json');
  const checked = variables.validate({ name: 'itemId', value: 'item-1', byEnvironment: { 'env-1': 'item-2' } }, [], null, ['env-1']);
  assert.deepEqual(checked.problems, []);
  variables.save(file, [{ id: variables.newId(), ...checked.value }]);
  expectSnapshot('characterisation/shape-variables', shapeOf(read(file)));
});

test('custom requests file shape', (t) => {
  const file = path.join(tmp(t), 'custom-requests.json');
  const checked = customRequests.validate({ name: 'Health', method: 'GET', url: '/health', headers: [{ key: 'X-Tenant', value: 'sample' }], query: [{ key: 'q', value: '1' }] });
  assert.deepEqual(checked.problems, []);
  customRequests.save(file, [{ id: customRequests.newId(), ...checked.value }]);
  expectSnapshot('characterisation/shape-custom-requests', shapeOf(read(file)));
});

test('library file shape', (t) => {
  const file = path.join(tmp(t), 'library.json');
  const store = library.sanitizeStore({ favourites: [operation], collections: [{ id: 'col:1', name: 'Items', items: [operation] }], hiddenApis: [] });
  library.save(file, store);
  expectSnapshot('characterisation/shape-library', shapeOf(read(file)));
});

test('confirmations and response mappings file shapes', (t) => {
  const dir = tmp(t);
  confirmations.save(path.join(dir, 'confirmations.json'), { 'env-1': { GET: false, POST: true, PUT: true, PATCH: true, DELETE: true } });
  const mapping = responseMappings.validate({ workspaceId: 'w1', operationId: 'op-1', variableId: 'var:1', environmentId: 'env-1', segments: ['data', 'id'] }, [{ id: 'var:1' }], ['env-1']);
  assert.deepEqual(mapping.problems, []);
  responseMappings.save(path.join(dir, 'mappings.json'), [{ id: 'map:1', ...mapping.value, lastError: '' }]);
  expectSnapshot('characterisation/shape-confirmations-mappings', {
    confirmations: shapeOf(read(path.join(dir, 'confirmations.json'))),
    mappings: shapeOf(read(path.join(dir, 'mappings.json'))),
  });
});

test('request history file shape', (t) => {
  const file = path.join(tmp(t), 'history.json');
  const entry = requestHistory.sanitizeEntry({
    id: 'run:1', workspaceId: 'workspace:1',
    operation: { operationId: 'orders:create', serviceId: 'orders', serviceName: 'Orders', contractVersion: 'v1', method: 'POST', path: '/orders', summary: 'Create order' },
    environmentName: 'Local',
    request: { method: 'POST', url: 'https://example.test/orders', headers: { Accept: 'application/json' }, body: '{"name":"x"}' },
    response: { status: 201, headers: {}, body: '{"id":"1"}', durationMs: 20, problems: [] },
    outcome: 'success', createdAt: '2026-01-01T00:00:00.000Z',
  }, String, Date.parse('2026-01-01T00:00:00.000Z'));
  requestHistory.write(file, [{ ...entry, createdAt: '2026-01-01T00:00:00.000Z' }]);
  expectSnapshot('characterisation/shape-history', shapeOf(read(file)));
});
