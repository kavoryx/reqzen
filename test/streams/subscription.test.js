const test = require('node:test');
const assert = require('node:assert/strict');
const { start, SECRET } = require('../fixtures/servers/subscriptions');
const { openSubscription } = require('../../lib/streams/subscription');
const handler = require('../../lib/protocols/graphql-subscriptions');
const protocols = require('../../lib/protocols');

let fixture;
test.before(async () => { fixture = await start(); });
test.after(async () => { await fixture.close(); });

const ws = (p) => `${fixture.url.replace('http:', 'ws:')}${p}`;
const all = async (stream) => { const out = []; for await (const event of stream.events) out.push(event); return out; };
const take = async (stream, count) => {
  const iterator = stream.events[Symbol.asyncIterator]();
  const out = [];
  while (out.length < count) { const next = await iterator.next(); if (next.done) break; out.push(next.value); }
  return out;
};
const COUNTER = 'subscription Count($from: Int) { counter(from: $from) }';
const shown = (events) => events.map((e) => (e.type === 'message' ? `${e.event}:${e.data}` : e.type === 'close' ? `close:${e.by}:${e.clean}` : e.type));

test('graphql-transport-ws: the subscription is sent once after the connection is accepted, results arrive, and it completes cleanly', async () => {
  const stream = await openSubscription({ transport: 'websocket', url: ws('/graphql'), query: COUNTER, variables: { from: 1 }, operationName: 'Count' });
  assert.equal(stream.info.protocol, 'subscription');
  assert.equal(stream.info.subprotocol, 'graphql-transport-ws');
  const events = await all(stream);
  assert.deepEqual(shown(events), ['next:{"data":{"counter":1}}', 'next:{"data":{"counter":2}}', 'next:{"data":{"counter":3}}', 'close:server:true'].map((x) => x));
  const last = fixture.subscribed.filter((s) => s.transport === 'websocket').pop();
  assert.deepEqual(last.payload, { query: COUNTER, variables: { from: 1 }, operationName: 'Count' });
});

test('connection parameters go in connection_init only, and a refused connection is explained', async () => {
  const good = await openSubscription({ transport: 'websocket', url: ws('/graphql/auth'), query: COUNTER, connectionParams: { token: SECRET } });
  assert.equal((await all(good)).at(-1).clean, true);
  assert.equal(fixture.subscribed.filter((s) => s.path === '/graphql/auth').pop().params.token, SECRET);
  const bad = await openSubscription({ transport: 'websocket', url: ws('/graphql/auth'), query: COUNTER, connectionParams: { token: 'nope' } });
  const events = await all(bad);
  const close = events.at(-1);
  assert.equal(close.type, 'close');
  assert.equal(close.clean, true);
  assert.equal(close.code, 4403);
  assert.equal(events.some((e) => e.type === 'message'), false);
});

test('Stop sends complete to the server and closes cleanly; a subscription never sends anything else', async () => {
  const stream = await openSubscription({ transport: 'websocket', url: ws('/graphql'), query: 'subscription { ticks }' });
  const first = await take(stream, 2);
  assert.equal(first.length, 2);
  await assert.rejects(stream.send('x'), /only receives/);
  stream.stop();
  const rest = await all(stream);
  assert.deepEqual(rest.at(-1), { type: 'close', by: 'user', clean: true });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(fixture.stopped.includes('1'));
});

test('a server error ends the subscription as a failure and shows the errors', async () => {
  const stream = await openSubscription({ transport: 'websocket', url: ws('/graphql'), query: 'subscription { broken }' });
  const events = await all(stream);
  assert.deepEqual(shown(events), ['error:[{"message":"Boom"}]', 'close:server:false']);
  assert.match(events.at(-1).reason, /errors for this subscription/);
  assert.deepEqual(handler.classifyResult(events), { class: 'failed', reasons: [events.at(-1).reason] });
});

test('a server that answers pings, one that never accepts, and one that does not speak graphql-transport-ws are all handled', async () => {
  const ping = await openSubscription({ transport: 'websocket', url: ws('/graphql/ping'), query: COUNTER });
  assert.equal((await all(ping)).at(-1).clean, true);
  assert.ok(fixture.requests.some((r) => r.kind === 'pong'));
  await assert.rejects(openSubscription({ transport: 'websocket', url: ws('/graphql/wrongproto'), query: COUNTER }), /did not agree to the graphql-transport-ws protocol/);
});

test('a server that never sends connection_ack is given up on with a clear message (short timeout in this test)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stream = await openSubscription({ transport: 'websocket', url: ws('/graphql/noack'), query: COUNTER });
  t.mock.timers.tick(10_001);
  t.mock.timers.reset();
  const events = await all(stream);
  assert.ok(events.some((e) => e.type === 'error' && /connection_ack/.test(e.message)));
  assert.equal(events.at(-1).clean, false);
});

test('event-stream form: the document goes in the query string, results arrive, complete ends it, and keep-alives show nothing', async () => {
  const stream = await openSubscription({ transport: 'sse', url: `${fixture.url}/graphql/stream`, query: COUNTER, variables: { from: 2 }, operationName: 'Count' });
  assert.equal(stream.info.transport, 'sse');
  const events = await all(stream);
  assert.deepEqual(shown(events), ['next:{"data":{"counter":1}}', 'next:{"data":{"counter":2}}', 'next:{"data":{"counter":3}}', 'close:server:true']);
  assert.deepEqual(fixture.subscribed.filter((s) => s.transport === 'sse').pop().payload, { query: COUNTER, variables: { from: 2 }, operationName: 'Count' });
});

test('event-stream form: Stop ends it, and an error event fails it', async () => {
  const stream = await openSubscription({ transport: 'sse', url: `${fixture.url}/graphql/stream`, query: 'subscription { ticks }' });
  assert.equal((await take(stream, 2)).length, 2);
  stream.stop();
  assert.deepEqual((await all(stream)).at(-1), { type: 'close', by: 'user', clean: true });
  const broken = await openSubscription({ transport: 'sse', url: `${fixture.url}/graphql/stream`, query: 'subscription { broken }' });
  const events = await all(broken);
  assert.deepEqual(shown(events), ['error:[{"message":"Boom"}]', 'close:server:false']);
});

test('the handler reads only subscription documents; anything else counts as a write and is never started', () => {
  assert.equal(handler.classify({ query: 'subscription { a }' }), 'read');
  assert.equal(handler.classify({ query: 'subscription A { a } subscription B { b }' }), 'read');
  assert.equal(handler.classify({ query: 'query { a }' }), 'write');
  assert.equal(handler.classify({ query: 'mutation { a }' }), 'write');
  assert.equal(handler.classify({ query: 'subscription { a } mutation { b }' }), 'write');
  assert.equal(handler.classify({ query: '{ a }' }), 'write');
  assert.equal(handler.classify({ query: '' }), 'write');
  assert.equal(handler.classify({ query: 'subscription {' }), 'write');
  assert.equal(handler.classify({ query: '# mutation\nsubscription { a(text: "mutation") }' }), 'read');
  assert.equal(handler.confirmationMethod(null, 'GET', { query: 'mutation { a }' }), 'POST');
  assert.equal(handler.confirmationMethod(null, 'GET', { query: 'subscription { a }' }), 'GET');
  assert.equal(protocols.get('subscription'), handler);
});

test('buildRequest is pure and normalises its inputs', () => {
  const a = handler.buildRequest(null, { url: 'ws://x.test/graphql', query: 'subscription { a }', transport: 'carrier-pigeon', headers: { 'X-A': '1' }, variables: [1] });
  assert.deepEqual(a, { protocol: 'subscription', kind: 'connect', method: 'GET', transport: 'websocket', url: 'ws://x.test/graphql', headers: { 'X-A': '1' }, query: 'subscription { a }', variables: {}, operationName: '', connectionParams: {} });
  assert.equal(handler.buildRequest(null, { transport: 'sse' }).transport, 'sse');
});
