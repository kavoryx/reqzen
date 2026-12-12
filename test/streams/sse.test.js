const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../fixtures/servers/stream');
const { openSse } = require('../../lib/streams/sse');

let fixture;
test.before(async () => { fixture = await start(); });
test.after(async () => { await fixture.close(); });

const all = async (stream) => { const out = []; for await (const event of stream.events) out.push(event); return out; };

test('events arrive with their names, ids and joined data lines, then the stream ends cleanly', async () => {
  const stream = await openSse({ url: `${fixture.url}/sse/events` });
  assert.equal(stream.info.status, 200);
  const events = await all(stream);
  assert.deepEqual(events.filter((e) => e.type === 'message').map((e) => [e.event, e.id, e.data]), [['tick', '1', 'one'], ['message', '2', 'two\nlines']]);
  assert.deepEqual(events[events.length - 1], { type: 'close', by: 'server', clean: true });
  const request = fixture.requests.filter((r) => r.path === '/sse/events').pop();
  assert.equal(request.headers.accept, 'text/event-stream');
});

test('reserved headers cannot be set, and a user header is sent', async () => {
  const stream = await openSse({ url: `${fixture.url}/sse/events`, headers: { 'X-Test': 'yes', Accept: 'text/plain', 'Last-Event-ID': '99' } });
  await all(stream);
  const request = fixture.requests.filter((r) => r.path === '/sse/events').pop();
  assert.equal(request.headers['x-test'], 'yes');
  assert.equal(request.headers.accept, 'text/event-stream');
  assert.equal(request.headers['last-event-id'], undefined);
});

test('a forbidden answer and a non-stream answer are explained', async () => {
  await assert.rejects(openSse({ url: `${fixture.url}/sse/forbidden` }), (e) => e.status === 403 && /HTTP 403/.test(e.message));
  await assert.rejects(openSse({ url: `${fixture.url}/sse/notstream` }), /did not answer with an event stream/);
});

test('Stop ends a slow stream cleanly', async () => {
  const stream = await openSse({ url: `${fixture.url}/sse/slow` });
  const iterator = stream.events[Symbol.asyncIterator]();
  await iterator.next();
  stream.stop();
  const rest = [];
  for (;;) { const next = await iterator.next(); if (next.done) break; rest.push(next.value); }
  assert.deepEqual(rest[rest.length - 1], { type: 'close', by: 'user', clean: true });
});

test('the maximum duration ends a slow stream and says why', async () => {
  const stream = await openSse({ url: `${fixture.url}/sse/slow`, limits: { maxDurationMs: 1000 } });
  const events = await all(stream);
  assert.ok(events.filter((e) => e.type === 'message').length >= 3);
  assert.equal(events[events.length - 1].by, 'limit');
});

test('an event larger than the limit stops the stream with an explanation', async () => {
  const stream = await openSse({ url: `${fixture.url}/sse/big`, limits: { maxMessageBytes: 1024 * 1024 } });
  const events = await all(stream);
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.kind, 'limit');
  assert.match(error.message, /larger than the limit/);
});

test('a dropped connection ends the stream when reconnect is off, which is the default', async () => {
  const before = fixture.requests.filter((r) => r.path === '/sse/drop').length;
  const stream = await openSse({ url: `${fixture.url}/sse/drop` });
  const events = await all(stream);
  assert.equal(events.filter((e) => e.type === 'message').length, 1);
  assert.equal(fixture.requests.filter((r) => r.path === '/sse/drop').length - before, 1);
  assert.equal(events.some((e) => e.type === 'reconnecting'), false);
});

test('with reconnect on, the stream resumes with Last-Event-ID after a drop', async () => {
  const before = fixture.requests.filter((r) => r.path === '/sse/drop').length;
  const stream = await openSse({ url: `${fixture.url}/sse/drop`, reconnect: true });
  const events = await all(stream);
  assert.deepEqual(events.filter((e) => e.type === 'message').map((e) => e.data), ['before the drop', 'resumed after 1']);
  assert.equal(events.filter((e) => e.type === 'reconnecting').length, 1);
  const requests = fixture.requests.filter((r) => r.path === '/sse/drop').slice(before);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].headers['last-event-id'], '1');
}, { timeout: 15000 });

test('cancelling with a signal ends the stream with a cancelled error', async () => {
  const controller = new AbortController();
  const stream = await openSse({ url: `${fixture.url}/sse/slow`, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  const events = await all(stream);
  assert.equal(events.find((e) => e.type === 'error').kind, 'cancelled');
});

test('the destination rule applies to event streams too', async () => {
  await assert.rejects(openSse({ url: `${fixture.url}/sse/events`, policy: { origin: 'http://127.0.0.1:9', allowPrivate: true } }), /no longer matches the selected environment/);
});
