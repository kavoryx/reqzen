const test = require('node:test');
const assert = require('node:assert/strict');
const id = require('../lib/operationIdentity');
const merge = require('../lib/snapshotMerge');
const library = require('../lib/library');

const rest = { serviceId: 'shop', serviceName: 'Shop', httpMethod: 'get', pathTemplate: '/items/{itemId}/?q=1', contractVersion: 'v1' };
const gql = (field, operationType = 'query') => ({ serviceId: 'shop', serviceName: 'Shop', httpMethod: 'POST', pathTemplate: '/graphql', contractVersion: 'v1', protocol: 'graphql', operationType, graphql: { field } });

test('REST identity keeps the exact legacy key', () => {
  assert.equal(id.keyOf(rest), '{"serviceId":"shop","serviceName":"Shop","method":"GET","path":"/items/{}","version":"v1"}');
  assert.equal(merge.identityKey(rest), id.keyOf(rest));
});

test('two GraphQL fields on one endpoint are different operations', () => {
  assert.notEqual(id.keyOf(gql('items')), id.keyOf(gql('orders')));
  assert.notEqual(id.keyOf(gql('items')), id.keyOf(gql('items', 'mutation')));
  assert.notEqual(id.keyOf(gql('items')), id.keyOf({ ...gql('items'), protocol: undefined }));
});

test('identityKey round-trips and rejects bad input', () => {
  const key = id.identityKeyOf(rest);
  assert.equal(key, '["shop","rest","GET","/items/{}"]');
  assert.deepEqual(id.parseIdentityKey(key), { service: 'shop', protocol: 'rest', operationType: 'GET', name: '/items/{}' });
  assert.equal(id.identityKeyOf(gql('items')), '["shop","graphql","query","items"]');
  for (const bad of ['', 'x', '[]', '["a","soap","b","c"]', '["a","rest","","c"]', '[1,2,3,4]']) assert.throws(() => id.parseIdentityKey(bad));
  assert.throws(() => id.identityKey({ serviceId: 's', protocol: 'graphql', operationType: '', name: 'x' }));
  assert.throws(() => id.identityKey({ serviceId: 's', protocol: 'rest', operationType: 'GET', name: ' ' }));
});

test('normalizePath handles query, params, slashes', () => {
  assert.equal(id.normalizePath('/a//b/{x}/?y=1#z'), '/a/b/{}');
  assert.equal(id.normalizePath(''), '/');
  assert.equal(id.normalizePath('/'), '/');
});

test('library key: REST unchanged, GraphQL separates fields', () => {
  assert.equal(id.libraryKey(rest), 'get Shop v1 /items/{itemId}/?q=1');
  assert.notEqual(id.libraryKey(gql('items')), id.libraryKey(gql('orders')));
});

test('library sanitizer keeps GraphQL fields and drops items without a field', () => {
  const sanitize = library.sanitizeItem;
  if (typeof sanitize !== 'function') return;
  const kept = sanitize({ ...gql('items'), graphqlField: 'items' });
  assert.equal(kept.protocol, 'graphql');
  assert.equal(kept.graphqlField, 'items');
  assert.equal(sanitize({ ...gql(''), graphql: {} }), null);
  assert.equal('protocol' in sanitize(rest), false);
});

test('legacy keys convert to the new form', () => {
  assert.equal(id.legacyToIdentityKey(id.keyOf(rest)), id.identityKeyOf(rest));
  assert.equal(id.legacyToIdentityKey({ method: 'post', path: '/a/{x}' }, { serviceId: 's' }), '["s","rest","POST","/a/{}"]');
  assert.equal(id.legacyToIdentityKey('nope'), null);
  assert.equal(id.legacyToIdentityKey({ method: 'GET' }), null);
});
