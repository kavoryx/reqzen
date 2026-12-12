// The stores in lib/ use the storage layer: a damaged file is restored from the last good copy instead of being lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const preferences = require('../lib/preferences');
const environments = require('../lib/environments');
const variables = require('../lib/variables');
const customRequests = require('../lib/customRequests');
const confirmations = require('../lib/confirmations');
const library = require('../lib/library');
const tokenTypes = require('../lib/tokenTypes');
const responseMappings = require('../lib/responseMappings');
const requestHistory = require('../lib/requestHistory');
const storage = require('../lib/storage');

function dir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'integration-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const damage = (file) => fs.writeFileSync(file, '{"truncated":');

test('preferences recover the previous settings after damage', (t) => {
  const f = path.join(dir(t), 'preferences.json');
  preferences.save(f, { ...preferences.DEFAULTS, palette: 'teal' });
  preferences.save(f, { ...preferences.DEFAULTS, palette: 'violet' });
  damage(f);
  assert.equal(preferences.load(f).palette, 'teal');
});

test('environments, variables, custom requests and confirmations recover the previous version', (t) => {
  const d = dir(t);
  const envFile = path.join(d, 'environments.json');
  const one = [{ id: 'yours:1', name: 'One', baseUrl: 'https://one.example.test', production: false, enabled: true }];
  environments.save(envFile, one);
  environments.save(envFile, [...one, { id: 'yours:2', name: 'Two', baseUrl: 'https://two.example.test', production: false, enabled: true }]);
  damage(envFile);
  assert.deepEqual(environments.load(envFile).map((e) => e.name), ['One']);

  const varFile = path.join(d, 'variables.json');
  variables.save(varFile, [{ id: 'var:1', name: 'a', value: '1', byEnvironment: {} }]);
  variables.save(varFile, [{ id: 'var:1', name: 'a', value: '2', byEnvironment: {} }]);
  damage(varFile);
  assert.equal(variables.load(varFile)[0].value, '1');

  const customFile = path.join(d, 'custom.json');
  const req = customRequests.validate({ name: 'Health', method: 'GET', url: '/health' }).value;
  customRequests.save(customFile, [{ id: customRequests.newId(), ...req }]);
  customRequests.save(customFile, []);
  damage(customFile);
  assert.equal(customRequests.load(customFile).length, 1);

  const confFile = path.join(d, 'confirmations.json');
  confirmations.save(confFile, { e1: { GET: true, POST: true, PUT: true, PATCH: true, DELETE: true } });
  confirmations.save(confFile, {});
  damage(confFile);
  assert.deepEqual(Object.keys(confirmations.load(confFile)), ['e1']);
});

test('library, token types, response mappings and request history recover the previous version', (t) => {
  const d = dir(t);
  const op = { operationId: 'op-1', serviceName: 'shop-service', contractVersion: 'v1', httpMethod: 'GET', pathTemplate: '/items', summary: 'List', contextPath: '', defaultBaseUrl: '' };
  const libFile = path.join(d, 'library.json');
  library.save(libFile, library.sanitizeStore({ favourites: [op], collections: [] }));
  library.save(libFile, library.sanitizeStore({ favourites: [], collections: [] }));
  damage(libFile);
  assert.equal(library.load(libFile).favourites.length, 1);

  const ttFile = path.join(d, 'token-types.json');
  const type = { id: 'tt:a', name: 'User', operationId: 'op-u', tokenField: 'access_token', body: '' };
  tokenTypes.save(ttFile, tokenTypes.normalize({ version: 2, environments: { a: { types: [type] } } }));
  tokenTypes.save(ttFile, []);
  damage(ttFile);
  assert.equal(tokenTypes.load(ttFile).length, 1);

  const mapFile = path.join(d, 'mappings.json');
  const m = { id: 'map:1', workspaceId: 'w', operationId: 'op', variableId: 'var:1', environmentId: 'e', segments: ['a'], lastError: '' };
  responseMappings.save(mapFile, [m]);
  responseMappings.save(mapFile, []);
  damage(mapFile);
  assert.equal(responseMappings.load(mapFile).length, 1);

  const histFile = path.join(d, 'history.json');
  const entry = requestHistory.sanitizeEntry({
    id: 'run:1', workspaceId: 'w:1', operation: { operationId: 'o', serviceId: 's', serviceName: 'S', contractVersion: 'v1', method: 'GET', path: '/x', summary: 's' },
    environmentName: 'Local', request: { method: 'GET', url: 'https://example.test/x', headers: {}, body: '' },
    response: { status: 200, headers: {}, body: '', durationMs: 1, problems: [] }, outcome: 'success', createdAt: '2026-01-01T00:00:00.000Z',
  }, String, Date.parse('2026-01-01T00:00:00.000Z'));
  requestHistory.write(histFile, [{ ...entry, createdAt: '2026-01-01T00:00:00.000Z' }]);
  requestHistory.write(histFile, []);
  fs.writeFileSync(histFile, '[{"schemaVersion":');
  assert.equal(requestHistory.read(histFile).length, 1);
});

test('a recovery is visible as a storage event', (t) => {
  const f = path.join(dir(t), 'preferences.json');
  storage.clearEvents();
  preferences.save(f, preferences.DEFAULTS);
  preferences.save(f, { ...preferences.DEFAULTS, palette: 'amber' });
  damage(f);
  preferences.load(f);
  assert.ok(storage.getEvents().some((e) => e.type === 'recovered' && e.file === 'preferences.json'));
});
