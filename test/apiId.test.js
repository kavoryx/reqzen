const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { apiIdOf } = require('../lib/apiId');
const library = require('../lib/library');
const requestHistory = require('../lib/requestHistory');
const { migrate } = require('../lib/apiIdMigration');

// The same list is in ui/src/lib/apiId.test.ts.
const VECTORS = [
  [{ serviceName: 'shop', httpMethod: 'GET', pathTemplate: '/items/{id}', contractVersion: 'v1' }, 'api_1kp4l9n1we6'],
  [{ serviceName: 'shop', method: 'get', path: '/items/{itemId}', contractVersion: 'v1' }, 'api_1kp4l9n1we6'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'query', graphql: { field: 'orders' }, httpMethod: 'POST', pathTemplate: '/graphql' }, 'api_20mizcbrmol'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'query', graphqlField: 'customers', method: 'POST', path: '/graphql' }, 'api_13of16si774'],
  [{ serviceName: 'shop', protocol: 'graphql', operationType: 'mutation', graphqlField: 'orders' }, 'api_1f8lhlwoffk'],
  [{ serviceId: 'svc-1', httpMethod: 'POST', pathTemplate: '/graphql' }, 'api_1yk3u18gt1g'],
];

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-apiid-'));

test('api ids are fixed values, the same for a catalog operation, a saved item and a History record', () => {
  for (const [api, expected] of VECTORS) assert.equal(apiIdOf(api), expected);
});

test('GraphQL fields on one address, and a field as query and as mutation, all get different ids', () => {
  assert.equal(new Set(VECTORS.slice(2, 5).map(([api]) => apiIdOf(api))).size, 3);
});

test('a missing field or an unusual record never throws', () => {
  assert.match(apiIdOf(null), /^api_[0-9a-z]{11}$/);
  assert.match(apiIdOf({}), /^api_[0-9a-z]{11}$/);
  assert.match(apiIdOf({ protocol: 'graphql', serviceName: 's' }), /^api_/);
});

test('saved library items get their id from what they are, ignoring any id in the file, and two GraphQL fields are two items', () => {
  const base = { serviceName: 'shop', contractVersion: '', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'query' };
  const store = library.sanitizeStore({ favourites: [{ ...base, graphqlField: 'orders', apiId: 'api_forged' }, { ...base, graphqlField: 'customers' }, { ...base, graphqlField: 'orders' }] });
  assert.equal(store.favourites.length, 2);
  assert.deepEqual(store.favourites.map((item) => item.apiId), [apiIdOf({ ...base, graphqlField: 'orders' }), apiIdOf({ ...base, graphqlField: 'customers' })]);
});

test('reconcile keeps a saved API only when the snapshot still has the same api id', () => {
  const store = library.sanitizeStore({ favourites: [
    { serviceName: 'shop', contractVersion: '', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'query', graphqlField: 'orders' },
    { serviceName: 'shop', contractVersion: '', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'query', graphqlField: 'gone' },
  ] });
  const kept = library.reconcileStore(store, [{ serviceName: 'shop', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'query', graphql: { field: 'orders' } }]);
  assert.deepEqual(kept.favourites.map((item) => item.graphqlField), ['orders']);
});

test('History entries carry the api id, and Recent APIs group and report by it', () => {
  const dir = temp();
  try {
    const store = requestHistory.createStore(path.join(dir, 'history.json'));
    const run = (id, field) => ({
      id, workspaceId: 'w1',
      operation: { operationId: `svc.query.${field}`, serviceId: 'svc', serviceName: 'shop', contractVersion: '', method: 'POST', path: '/graphql', summary: field, protocol: 'graphql', operationType: 'query', graphqlField: field },
      request: { method: 'POST', url: 'https://example.test/graphql', headers: {}, body: '{}' },
      response: { status: 200, headers: {}, body: field, durationMs: 1, problems: [] },
      outcome: 'success',
    });
    const first = store.add(run('r1', 'orders'), String);
    store.add(run('r2', 'customers'), String);
    store.add(run('r3', 'orders'), String);
    assert.equal(first.apiId, apiIdOf({ serviceName: 'shop', protocol: 'graphql', operationType: 'query', graphqlField: 'orders' }));
    const recent = store.listRecent();
    assert.deepEqual(recent.map((row) => row.operation.graphqlField), ['orders', 'customers']);
    assert.equal(recent[0].apiId, first.apiId);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the one-time fresh start clears Favorites (after a backup) and Recent, keeps collections, and runs once', () => {
  const dir = temp();
  try {
    const libraryFile = path.join(dir, 'library.json');
    const recentHiddenFile = path.join(dir, 'request-history', 'recent-hidden.json');
    const markerFile = path.join(dir, 'api-id-migration.json');
    const item = { serviceName: 'shop', contractVersion: 'v1', httpMethod: 'GET', pathTemplate: '/items', summary: '' };
    library.save(libraryFile, { favourites: [item], collections: [{ id: 'col:1', name: 'Mine', items: [item] }], hiddenApis: [] });
    const store = requestHistory.createStore(path.join(dir, 'history.json'));
    store.add({ id: 'r1', workspaceId: 'w1', operation: { operationId: 'o', serviceName: 'shop', method: 'GET', path: '/items', contractVersion: 'v1' }, request: { method: 'GET', url: 'https://example.test/items', headers: {}, body: '' }, response: { status: 200, headers: {}, body: '', durationMs: 1, problems: [] }, outcome: 'success' }, String);
    assert.equal(store.listRecent().length, 1);

    const first = migrate({ libraryFile, recentHiddenFile, historyStore: store, markerFile });
    assert.deepEqual([first.ran, first.favouritesCleared, first.recentCleared], [true, 1, 1]);
    assert.equal(library.load(libraryFile).favourites.length, 0);
    assert.equal(library.load(libraryFile).collections[0].items.length, 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'library.before-api-id.json'), 'utf8')).favourites.length, 1);
    const hidden = new Set(JSON.parse(fs.readFileSync(recentHiddenFile, 'utf8')));
    assert.equal(store.listRecent({ hiddenKeys: hidden }).length, 0);

    // A favourite added afterwards is not cleared by a second start.
    library.save(libraryFile, { ...library.load(libraryFile), favourites: [item] });
    assert.equal(migrate({ libraryFile, recentHiddenFile, historyStore: store, markerFile }).ran, false);
    assert.equal(library.load(libraryFile).favourites.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the fresh start on a brand new install does nothing harmful and leaves a marker', () => {
  const dir = temp();
  try {
    const markerFile = path.join(dir, 'api-id-migration.json');
    const result = migrate({ libraryFile: path.join(dir, 'library.json'), recentHiddenFile: path.join(dir, 'h', 'recent-hidden.json'), historyStore: null, markerFile });
    assert.equal(result.ran, true);
    assert.ok(fs.existsSync(markerFile));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
