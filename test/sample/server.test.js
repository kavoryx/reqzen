'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { start, isLoopback, MAX_BODY } = require('../../lib/sample/server');
const catalog = require('../../lib/sample/catalog.json');
const { build } = require('../../scripts/build-sample-catalog');

let sample;
test.before(async () => { sample = await start(); });
test.after(async () => { await sample.close(); });

const call = (method, path, { body, headers = {}, host } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: sample.port, method, path, headers: { ...(data !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(host ? { host } : {}), ...headers } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => { let json; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
  });
  req.on('error', reject);
  if (data !== undefined) req.write(data);
  req.end();
});
const gql = (query, variables) => call('POST', '/graphql', { body: { query, variables } });

// --- SEC-N17 ---------------------------------------------------------------------------------------------------------------------
test('it listens on the loopback address only, on a random port', () => {
  const address = sample.server.address();
  assert.equal(address.address, '127.0.0.1');
  assert.ok(address.port > 1023);
  assert.match(sample.url, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('asking for another address to listen on is refused', async () => {
  for (const host of ['0.0.0.0', '::', '192.168.1.5', 'example.com', '']) await assert.rejects(() => start({ host }), /loopback/);
});

test('isLoopback accepts loopback addresses and nothing else', () => {
  for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(a), true, a);
  for (const a of ['10.0.0.5', '192.168.0.2', '8.8.8.8', '::ffff:10.0.0.1', 'fe80::1', '', undefined, null, '127']) assert.equal(isLoopback(a), false, String(a));
});

test('a client that is not on loopback is refused and disconnected', () => {
  let status = 0; let ended = false; let destroyed = false;
  const req = { socket: { remoteAddress: '192.168.1.20', destroy() { destroyed = true; } }, headers: { host: `127.0.0.1:${sample.port}` }, url: '/health', method: 'GET', on() { return req; } };
  const res = { writeHead(code) { status = code; }, end() { ended = true; } };
  sample.server.emit('request', req, res);
  assert.equal(status, 403);
  assert.ok(ended && destroyed);
});

test('a request for a different host name (DNS rebinding) or a different port is refused', async () => {
  assert.equal((await call('GET', '/health', { host: 'evil.example' })).status, 421);
  assert.equal((await call('GET', '/health', { host: `evil.example:${sample.port}` })).status, 421);
  assert.equal((await call('GET', '/health', { host: `127.0.0.1:${sample.port + 1}` })).status, 421);
  assert.equal((await call('GET', '/health', { host: `localhost:${sample.port}` })).status, 200);
});

test('a request from a web page (it has an Origin) is refused, and no CORS headers are ever sent', async () => {
  const blocked = await call('POST', '/shop/v1/orders', { headers: { origin: 'https://evil.example' }, body: { itemId: 'item-1' } });
  assert.equal(blocked.status, 403);
  const normal = await call('GET', '/health');
  assert.equal(normal.headers['access-control-allow-origin'], undefined);
  const preflight = await call('OPTIONS', '/shop/v1/items', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
  assert.notEqual(preflight.status, 200);
  assert.equal(preflight.headers['access-control-allow-origin'], undefined);
});

test('a large body is refused and a body that is not JSON is explained', async () => {
  const big = await call('POST', '/shop/v1/items', { body: JSON.stringify({ name: 'x'.repeat(MAX_BODY) }) });
  assert.equal(big.status, 413);
  assert.equal((await call('POST', '/shop/v1/items', { body: '{not json' })).status, 400);
  assert.equal((await call('POST', '/shop/v1/items', { body: 'name=x', headers: { 'content-type': 'text/plain' } })).status, 400);
});

test('close stops the server', async () => {
  const other = await start();
  await other.close();
  await assert.rejects(() => new Promise((resolve, reject) => { const r = http.get(`${other.url}/health`, resolve); r.on('error', reject); }));
});

// --- REST ------------------------------------------------------------------------------------------------------------------------
test('every REST operation in the catalog is served, and nothing else is needed', async () => {
  const rest = catalog.operations.filter((o) => o.protocol !== 'graphql');
  const sampleParams = { itemId: 'item-1', orderId: 'order-1' };
  const bodies = { 'POST /shop/v1/items': { name: 'Test item' }, 'POST /shop/v1/orders': { itemId: 'item-1', quantity: 1 } };
  for (const op of rest) {
    if (op.httpMethod === 'DELETE') continue; // covered below so the item it removes is a fresh one
    const filled = op.pathTemplate.replace(/\{(\w+)\}/g, (_, name) => sampleParams[name] || 'x');
    const key = `${op.httpMethod} ${op.pathTemplate}`;
    const result = await call(op.httpMethod, filled, bodies[key] ? { body: bodies[key] } : {});
    assert.ok([200, 201, 409].includes(result.status), `${key} -> ${result.status} ${result.text}`);
    assert.notEqual(result.json && result.json.error, 'Unknown route.', key);
  }
  const made = await call('POST', '/shop/v1/items', { body: { name: 'To delete' } });
  assert.equal((await call('DELETE', `/shop/v1/items/${made.json.id}`)).status, 204);
  assert.equal((await call('DELETE', `/shop/v1/items/${made.json.id}`)).status, 404);
  assert.ok(rest.some((o) => o.httpMethod === 'DELETE'));
});

test('items: list, filter, one, create, validation and not found', async () => {
  const outdoor = await call('GET', '/shop/v1/items?category=outdoor');
  assert.deepEqual(outdoor.json.items.map((i) => i.category), ['outdoor', 'outdoor', 'outdoor']);
  assert.equal((await call('GET', '/shop/v1/items/item-2')).json.name, 'Steel bottle');
  assert.equal((await call('GET', '/shop/v1/items/nope')).status, 404);
  assert.equal((await call('POST', '/shop/v1/items', { body: { category: 'x' } })).status, 400);
  assert.equal((await call('POST', '/shop/v1/items', { body: { name: 'A', price: -1 } })).status, 400);
  assert.equal((await call('POST', '/shop/v1/items', { body: [1] })).status, 400);
  const page2 = await call('GET', '/shop/v1/items?page=1');
  assert.equal(page2.json.page, 1);
});

test('orders: place, cancel, cancel again conflicts, unknown item is not found, bad quantity is refused', async () => {
  const placed = await call('POST', '/shop/v1/orders', { body: { itemId: 'item-3', quantity: 2 } });
  assert.equal(placed.status, 201);
  assert.equal(placed.json.status, 'OPEN');
  const cancelled = await call('POST', `/shop/v1/orders/${placed.json.id}/cancel`);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.status, 'CANCELLED');
  assert.equal((await call('POST', `/shop/v1/orders/${placed.json.id}/cancel`)).status, 409);
  assert.equal((await call('POST', '/shop/v1/orders/missing/cancel')).status, 404);
  assert.equal((await call('POST', '/shop/v1/orders', { body: { itemId: 'nope' } })).status, 404);
  assert.equal((await call('POST', '/shop/v1/orders', { body: { itemId: 'item-1', quantity: 0 } })).status, 400);
  assert.equal((await call('POST', '/shop/v1/orders', { body: { itemId: 'item-1', quantity: 1.5 } })).status, 400);
  assert.ok((await call('GET', '/shop/v1/orders?status=SHIPPED')).json.orders.every((o) => o.status === 'SHIPPED'));
});

test('the staging path answers as another environment, and a wrong method is explained', async () => {
  const staging = await call('GET', '/staging/shop/v1/items/item-1');
  assert.equal(staging.status, 200);
  assert.equal(staging.headers['x-sample-environment'], 'staging');
  assert.equal((await call('GET', '/health')).headers['x-sample-environment'], 'local');
  const wrong = await call('PUT', '/shop/v1/items');
  assert.equal(wrong.status, 405);
  assert.match(wrong.headers.allow, /GET/);
  assert.equal((await call('GET', '/nothing/here')).status, 404);
  assert.equal((await call('GET', '/shop/v1/items/%E0%A4%A')).status, 404);
});

// --- GraphQL ---------------------------------------------------------------------------------------------------------------------
test('every GraphQL operation in the catalog runs', async () => {
  const keys = catalog.operations.filter((o) => o.protocol === 'graphql').map((o) => o.graphql.operationKey).sort();
  assert.deepEqual(keys, ['mutation.cancelOrder', 'mutation.createOrder', 'query.item', 'query.items', 'query.order', 'query.orders']);
  assert.deepEqual((await gql('{ items { items { id name } page total } }')).json.data.items.page, 0);
  assert.equal((await gql('query($id: ID!) { item(id: $id) { name } }', { id: 'item-1' })).json.data.item.name, 'Trail backpack');
  assert.ok((await gql('{ orders(status: OPEN) { orders { id status item { name } } } }')).json.data.orders.orders.length >= 1);
  assert.equal((await gql('{ order(id: "order-2") { quantity item { id } } }')).json.data.order.item.id, 'item-3');
  const created = await gql('mutation($input: OrderInput!) { createOrder(input: $input) { id status item { name } } }', { input: { itemId: 'item-4', quantity: 3 } });
  assert.equal(created.json.data.createOrder.status, 'OPEN');
  const cancelled = await gql('mutation($id: ID!) { cancelOrder(id: $id) { id status } }', { id: created.json.data.createOrder.id });
  assert.equal(cancelled.json.data.cancelOrder.status, 'CANCELLED');
});

test('GraphQL: a request that ran answers 200 with errors in the body; a request that cannot be read answers 400', async () => {
  const partial = await gql('{ item(id: "item-1") { id nope } }');
  assert.equal(partial.status, 200);
  assert.equal(partial.json.data.item.id, 'item-1');
  assert.match(partial.json.errors[0].message, /Cannot query field "nope" on type "Item"/);
  const missing = await gql('{ item { id } }');
  assert.equal(missing.status, 200);
  assert.equal(missing.json.data.item, null);
  assert.match(missing.json.errors[0].message, /"id" of type "ID!" is required/);
  assert.equal((await call('POST', '/graphql', { body: {} })).status, 400);
  assert.equal((await call('POST', '/graphql', { body: '[1]' })).status, 400);
  assert.equal((await call('POST', '/graphql', { body: { query: '{ a }', variables: [1] } })).status, 400);
  assert.equal((await call('GET', '/graphql')).status, 405);
});

test('GraphQL: unsupported features say so plainly', async () => {
  for (const [query, pattern] of [
    ['{ __schema { types { name } } }', /Introspection is not available/],
    ['{ items { ...F } }', /Fragments are not supported/],
    ['{ items @include(if: true) { page } }', /Directives are not supported/],
    ['subscription { items { page } }', /Subscriptions are not supported/],
    ['{ items { page }', /Syntax error/],
    ['{ items(page: "x") { page } }', /must be a whole number/],
    ['{ orders(status: SOMETHING) { page } }', /must be one of OPEN, CANCELLED, SHIPPED/],
  ]) {
    const result = await gql(query);
    assert.match(result.json.errors[0].message, pattern, query);
  }
});

test('GraphQL: aliases, __typename, variable defaults and several root fields', async () => {
  const result = await gql('query Q($size: Int = 2) { first: items(size: $size) { __typename items { id } } second: item(id: "item-8") { name } __typename }');
  assert.equal(result.json.data.first.__typename, 'ItemPage');
  assert.equal(result.json.data.first.items.length, 2);
  assert.equal(result.json.data.second.name, 'Monitor stand');
  assert.equal(result.json.data.__typename, 'Query');
});

// --- the catalog -----------------------------------------------------------------------------------------------------------------
test('the checked-in catalog matches the sample project, and has no machine paths or secrets', () => {
  assert.equal(`${JSON.stringify(JSON.parse(build()), null, 2)}\n`, require('node:fs').readFileSync(require.resolve('../../lib/sample/catalog.json'), 'utf8'));
  const text = JSON.stringify(catalog);
  assert.doesNotMatch(text, /\/Users\/|\/home\/|[A-Za-z]:\\\\|Bearer |password|secret/i);
  assert.equal(catalog.operations.length, 15);
  assert.deepEqual(catalog.environments, []);
  assert.equal(catalog.services.length, 1);
});
