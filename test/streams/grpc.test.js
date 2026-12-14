const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../fixtures/servers/grpc');
const { openGrpc } = require('../../lib/streams/grpc');

let fixture;
test.before(async () => { fixture = await start(); });
test.after(async () => { await fixture.close(); });

const call = (name, extra = {}) => {
  const m = fixture.schema.services['demo.v1.Shop'].methods.find((x) => x.name === name);
  return openGrpc({ url: fixture.url, rpc: { service: 'demo.v1.Shop', ...m }, schema: fixture.schema, ...extra });
};
const all = async (stream) => { const out = []; for await (const event of stream.events) out.push(event); return out; };
const data = (events, type) => events.filter((e) => e.type === type).map((e) => JSON.parse(e.data));
const lastCall = () => fixture.requests[fixture.requests.length - 1];

test('a unary call sends one message, reads one, and ends with status OK', async () => {
  const events = await all(await call('GetItem', { messages: [{ id: 'item-1' }] }));
  assert.deepEqual(data(events, 'sent'), [{ id: 'item-1' }]);
  assert.deepEqual(data(events, 'message'), [{ id: 'item-1', name: 'Fixture widget', count: '3', tags: ['a', 'b'] }]);
  const close = events[events.length - 1];
  assert.deepEqual([close.type, close.clean, close.code, close.status], ['close', true, 0, 'OK']);
  assert.equal(events.find((e) => e.type === 'headers').headers['x-fixture'], 'yes');
  const seen = lastCall();
  assert.equal(seen.path, '/demo.v1.Shop/GetItem');
  assert.equal(seen.headers['content-type'], 'application/grpc');
  assert.equal(seen.headers.te, 'trailers');
  assert.match(seen.headers['grpc-timeout'], /^30000m$/);
  assert.deepEqual(seen.messages, [{ id: 'item-1' }]);
});

test('an error status is a proper end: the code, its name and the server message are reported', async () => {
  const events = await all(await call('GetItem', { messages: [{ id: 'missing' }] }));
  const close = events[events.length - 1];
  assert.deepEqual([close.clean, close.code, close.status, close.reason], [false, 5, 'NOT_FOUND', 'NOT_FOUND: no item with id missing']);
  assert.equal(events.some((e) => e.type === 'message'), false);
});

test('a server-streaming call delivers every message in order, then OK', async () => {
  const events = await all(await call('ListItems', { messages: [{ id: 'all' }] }));
  assert.deepEqual(data(events, 'message').map((m) => m.id), ['item-1', 'item-2']);
  assert.equal(events[events.length - 1].status, 'OK');
});

test('a client-streaming call sends several messages, finishes sending, and gets one answer', async () => {
  const stream = await call('PutItems', { messages: [{ name: 'one' }] });
  await stream.send('{"name":"two"}');
  await stream.send({ name: 'three' });
  assert.equal(stream.sent, 3);
  stream.end();
  const events = await all(stream);
  assert.deepEqual(data(events, 'message'), [{ received: 3, names: 'one,two,three' }]);
  assert.deepEqual(lastCall().messages.map((m) => m.name), ['one', 'two', 'three']);
});

test('a bidirectional call answers each message while the call is open', async () => {
  const stream = await call('Chat', { messages: [] });
  await stream.send('{"name":"ping"}');
  const seen = [];
  const iterator = stream.events[Symbol.asyncIterator]();
  while (!seen.some((e) => e.type === 'message')) { const next = await iterator.next(); if (next.done) break; seen.push(next.value); }
  assert.deepEqual(data(seen, 'message').map((m) => m.name), ['PING']);
  await stream.send('{"name":"pong"}');
  stream.end();
  const rest = [];
  for (;;) { const next = await iterator.next(); if (next.done) break; rest.push(next.value); }
  assert.deepEqual(data(rest, 'message').map((m) => m.name), ['PONG']);
  assert.equal(rest[rest.length - 1].status, 'OK');
});

test('a message to a call that takes one message, or sent after Finish, is refused with a plain reason', async () => {
  const unary = await call('GetItem', { messages: [{ id: 'item-1' }] });
  await assert.rejects(unary.send('{"id":"x"}'), /takes one request message/);
  await all(unary);
  const stream = await call('PutItems', { messages: [] });
  stream.end();
  await assert.rejects(stream.send('{"name":"late"}'), /already finished sending/);
  await all(stream);
  const open = await call('PutItems', { messages: [] });
  await assert.rejects(open.send('{"name": 5}'), /request message is not valid.*name: Expected text/);
  await assert.rejects(open.send('not json'), /not valid JSON/);
  open.stop(); await all(open);
});

test('the request message is checked before anything connects', async () => {
  const before = fixture.requests.length;
  await assert.rejects(call('GetItem', { messages: [{ id: 5 }] }), (e) => e.invalidMessage && /id: Expected text/.test(e.message));
  await assert.rejects(call('GetItem', { messages: [] }), /exactly one request message/);
  assert.equal(fixture.requests.length, before);
});

test('metadata is sent, names are lower-cased, and reserved or malformed metadata is refused', async () => {
  await all(await call('GetItem', { messages: [{ id: 'item-1' }], metadata: { 'X-Trace-Id': 'abc-1', authorization: 'Bearer FAKE-GRPC-TOKEN' } }));
  assert.equal(lastCall().headers['x-trace-id'], 'abc-1');
  assert.equal(lastCall().headers.authorization, 'Bearer FAKE-GRPC-TOKEN');
  await assert.rejects(call('GetItem', { messages: [{ id: 'item-1' }], metadata: { 'grpc-timeout': '1S' } }), /reserved/);
  await assert.rejects(call('GetItem', { messages: [{ id: 'item-1' }], metadata: { 'content-type': 'x' } }), /set by Reqzen/);
});

test('the deadline ends a slow call with DEADLINE_EXCEEDED, and tells the server', async () => {
  const started = Date.now();
  const events = await all(await call('SlowCall', { messages: [{ id: 'x' }], deadlineMs: 300 }));
  assert.ok(Date.now() - started < 2500);
  const close = events[events.length - 1];
  assert.deepEqual([close.by, close.clean, close.code, close.status], ['deadline', false, 4, 'DEADLINE_EXCEEDED']);
  assert.match(close.reason, /within 300 ms/);
  assert.equal(lastCall().headers['grpc-timeout'], '300m');
});

test('Stop ends a call that is still running, and the server sees it cancelled', async () => {
  const stream = await call('SlowCall', { messages: [{ id: 'x' }], deadlineMs: 20000 });
  setTimeout(() => stream.stop(), 100);
  const events = await all(stream);
  const close = events[events.length - 1];
  assert.deepEqual([close.by, close.clean, close.status], ['user', true, 'CANCELLED']);
});

test('the maximum duration ends a long call and says why', async () => {
  const events = await all(await call('SlowCall', { messages: [{ id: 'x' }], deadlineMs: 20000, limits: { maxDurationMs: 1000 } }));
  assert.equal(events[events.length - 1].by, 'limit');
});

test('a message larger than the limit stops the call with an explanation, and a long one is kept as a preview', async () => {
  const events = await all(await call('BigItems', { messages: [{ id: 'x' }], limits: { maxMessageBytes: 1024 * 1024 } }));
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.kind, 'limit');
  assert.match(error.message, /larger than the limit/);
  const preview = await all(await call('BigItems', { messages: [{ id: 'x' }], limits: { maxMessageBytes: 8 * 1024 * 1024, previewBytes: 500 } }));
  const message = preview.find((e) => e.type === 'message');
  assert.equal(message.truncated, true);
  assert.ok(message.size > 3 * 1024 * 1024);
  assert.equal(message.data.length, 500);
});

test('an unknown method answers UNIMPLEMENTED, and cancelling with a signal ends the call', async () => {
  const stream = await openGrpc({ url: fixture.url, rpc: { service: 'demo.v1.Shop', name: 'Nope', input: 'demo.v1.GetRequest', output: 'demo.v1.Item' }, schema: fixture.schema, messages: [{ id: 'x' }] });
  const events = await all(stream);
  assert.deepEqual([events[events.length - 1].code, events[events.length - 1].status], [12, 'UNIMPLEMENTED']);
  const controller = new AbortController();
  const slow = await call('SlowCall', { messages: [{ id: 'x' }], deadlineMs: 20000, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  const cancelled = await all(slow);
  assert.equal(cancelled.find((e) => e.type === 'error').kind, 'cancelled');
});

test('the destination rule applies to gRPC too', async () => {
  await assert.rejects(call('GetItem', { messages: [{ id: 'item-1' }], policy: { origin: 'http://127.0.0.1:9', allowPrivate: true } }), /no longer matches the selected environment/);
  const ok = await call('GetItem', { messages: [{ id: 'item-1' }], policy: { origin: fixture.url, allowPrivate: true } });
  assert.equal((await all(ok)).pop().status, 'OK');
});
