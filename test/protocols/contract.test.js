const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const protocols = require('../../lib/protocols');
const { runContractSuite, runStreamContractSuite } = require('../../lib/protocols/contract.test-suite');

const QUERY = 'query Items { items { id } }';
const MUTATION = 'mutation Add { add { id } }';

runContractSuite({
  test, assert, handler: protocols.get('rest'),
  fixtures: {
    operation: { protocol: 'rest', operationId: 'list' },
    inputs: { method: 'get', url: 'http://127.0.0.1:1/shop/v1/items', headers: { Accept: 'application/json' }, body: undefined },
    classify: [
      { request: { method: 'GET' }, expected: 'read' },
      { request: { method: 'HEAD' }, expected: 'read' },
      { request: { method: 'OPTIONS' }, expected: 'read' },
      { request: { method: 'POST' }, expected: 'write' },
      { request: { method: 'PUT' }, expected: 'write' },
      { request: { method: 'PATCH' }, expected: 'write' },
      { request: { method: 'DELETE' }, expected: 'destructive' },
      { request: { method: 'SURPRISE' }, expected: 'write', why: 'an unknown method counts as a write' },
    ],
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"items":[]}' },
    successClass: 'success',
  },
});

runContractSuite({
  test, assert, handler: protocols.get('graphql'),
  fixtures: {
    operation: { protocol: 'graphql', operationId: 'items', operationType: 'query' },
    inputs: { url: 'http://127.0.0.1:1/graphql', query: QUERY, variables: { first: 5 }, operationName: 'Items' },
    classify: [
      { request: { method: 'POST', body: { mode: 'graphql', query: QUERY } }, expected: 'read', why: 'a query is a read although it is sent as POST' },
      { request: { method: 'POST', body: { mode: 'graphql', query: MUTATION } }, expected: 'write' },
      { request: { method: 'POST', body: 'not json' }, expected: 'write', why: 'a body that cannot be inspected counts as a write' },
    ],
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"data":{"items":[{"id":"1"}]}}' },
    successClass: 'success',
  },
});

runStreamContractSuite({
  test, assert, handler: protocols.get('websocket'),
  fixtures: { operation: { protocol: 'websocket' }, connect: { url: 'ws://127.0.0.1:1/ws/echo', headers: { 'X-Test': '1' } }, message: { kind: 'message', data: 'hi' } },
});
runStreamContractSuite({
  test, assert, handler: protocols.get('sse'),
  fixtures: { operation: { protocol: 'sse' }, connect: { url: 'http://127.0.0.1:1/sse/events' }, message: null },
});

runStreamContractSuite({
  test, assert, handler: protocols.get('grpc'),
  fixtures: { operation: { protocol: 'grpc' }, connect: { url: 'http://127.0.0.1:1', service: 'demo.v1.Shop', rpc: 'GetItem', messages: [{ id: 'x' }], deadlineMs: 5000 }, message: { kind: 'message', data: '{"id":"y"}' } },
});

runStreamContractSuite({
  test, assert, handler: protocols.get('subscription'),
  fixtures: { operation: { protocol: 'graphql' }, connect: { url: 'ws://127.0.0.1:1/graphql', query: 'subscription { counter }', transport: 'websocket' }, message: null },
});

test('gRPC: a call is a write unless its name starts with Get or List, and the user can change that', () => {
  const h = protocols.get('grpc');
  const classOf = (rpc, callClass) => h.classify(h.buildRequest({}, { url: 'u', service: 's.S', rpc, callClass }));
  const table = { GetItem: 'read', GetAll: 'read', ListItems: 'read', ListByOwner: 'read', DeleteItem: 'write', Create: 'write', Update: 'write', Search: 'write', Watch: 'write', getlower: 'write', '': 'write' };
  for (const [rpc, expected] of Object.entries(table)) assert.equal(classOf(rpc), expected, rpc);
  assert.equal(classOf('DeleteItem', 'read'), 'read', 'the user may say a call only reads');
  assert.equal(classOf('GetItem', 'write'), 'write', 'or that it writes');
  assert.equal(classOf('GetItem', 'nonsense'), 'read', 'an unknown setting falls back to the name rule');
  const write = h.buildRequest({}, { url: 'u', service: 's.S', rpc: 'DeleteItem' });
  assert.equal(h.confirmationMethod({}, 'POST', write), 'POST');
  assert.equal(h.confirmationMethod({}, 'POST', h.buildRequest({}, { url: 'u', service: 's.S', rpc: 'GetItem' })), 'GET');
});

test('the registry finds a handler by operation and refuses an incomplete one', () => {
  assert.equal(protocols.handlerFor({ protocol: 'graphql' }).id, 'graphql');
  assert.equal(protocols.handlerFor({ protocol: 'rest' }).id, 'rest');
  assert.equal(protocols.handlerFor(undefined).id, 'rest');
  assert.deepEqual(protocols.ids().slice(0, 5), ['rest', 'graphql', 'websocket', 'sse', 'grpc']);
  assert.throws(() => protocols.register({ id: 'half' }), /needs: .*describeOperation/);
});

test('GraphQL builds its JSON body from a document, and keeps a ready-made body', () => {
  const h = protocols.get('graphql');
  const built = h.buildRequest({}, { url: 'http://x.test/graphql', query: QUERY, variables: { a: 1 }, operationName: 'Items' });
  assert.equal(built.method, 'POST');
  assert.deepEqual(JSON.parse(built.body), { query: QUERY, variables: { a: 1 }, operationName: 'Items' });
  assert.equal(built.headers['Content-Type'], 'application/json');
  assert.equal(h.buildRequest({}, { url: 'u', body: '{"query":"{a}"}' }).body, '{"query":"{a}"}');
});

test('GraphQL classifies the JSON text it builds the same way as the builder definition', () => {
  const h = protocols.get('graphql');
  assert.equal(h.classify(h.buildRequest({}, { url: 'u', query: QUERY })), 'read');
  assert.equal(h.classify(h.buildRequest({}, { url: 'u', query: MUTATION })), 'write');
  assert.equal(h.classify({ method: 'POST', body: '{"variables":{}}' }), 'write');
});

test('sendOnce returns the response, and rethrows exactly what the transport threw', async () => {
  const rest = protocols.get('rest');
  const response = { status: 204, headers: {}, body: '' };
  assert.equal(await protocols.sendOnce(rest, { method: 'GET', url: 'u' }, { transport: { send: async () => response } }), response);
  const boom = new Error('reset');
  await assert.rejects(protocols.sendOnce(rest, { method: 'GET', url: 'u' }, { transport: { send: async () => { throw boom; } } }), (error) => error === boom);
});

// The lint rule: handlers never import anything that can open a connection or start a program. Only ctx.transport leaves the process.
test('lint: no file in lib/protocols imports a network or process module', () => {
  const banned = ['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns', 'ws', 'undici', 'node-fetch', 'axios', 'child_process', 'cluster', 'worker_threads'];
  const own = ['../httpRun', '../httpClient', '../transport'];
  const dir = path.join(__dirname, '..', '..', 'lib', 'protocols');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.js'));
  assert.ok(files.length >= 5);
  for (const name of files) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    const specifiers = [...text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)|from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] || m[2]);
    for (const specifier of specifiers) {
      const bare = specifier.replace(/^node:/, '').split('/')[0];
      assert.ok(!banned.includes(bare), `${name} imports ${specifier}`);
      assert.ok(!own.includes(specifier), `${name} imports ${specifier}`);
    }
    assert.ok(!/\bfetch\s*\(|new\s+WebSocket\b|XMLHttpRequest/.test(text.replace(/\/\/.*$/gm, '')), `${name} calls the network directly`);
  }
});
