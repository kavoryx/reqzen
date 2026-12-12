const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../fixtures/servers/stream');
const { openWebSocket } = require('../../lib/streams/websocket');

let fixture;
test.before(async () => { fixture = await start(); });
test.after(async () => { await fixture.close(); });

const wsUrl = (path) => `${fixture.url.replace('http:', 'ws:')}${path}`;
// Reads `count` events without ending the stream (a for-await break would release the iterator and finish it).
const take = async (stream, count) => {
  const iterator = stream.events[Symbol.asyncIterator]();
  const out = [];
  while (out.length < count) { const next = await iterator.next(); if (next.done) break; out.push(next.value); }
  return out;
};
const all = async (stream) => { const out = []; for await (const event of stream.events) out.push(event); return out; };

test('an echo server returns what is sent, text and binary, and Stop closes cleanly', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/echo') });
  assert.equal(stream.info.status, 101);
  await stream.send('hello');
  await stream.send(Buffer.from([1, 2, 3]).toString('base64'), { binary: true });
  const got = await take(stream, 2);
  assert.deepEqual(got.map((e) => [e.type, e.data, e.binary]), [['message', 'hello', false], ['message', 'AQID', true]]);
  assert.deepEqual(fixture.received.filter((r) => r.path === '/ws/echo').map((r) => r.text.length), [5, 3]);
  stream.stop();
  const rest = await all(stream);
  assert.deepEqual(rest.map((e) => [e.type, e.by, e.clean]), [['close', 'user', true]]);
});

test('headers are sent, and the reserved ones cannot be overridden or injected into', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/hello'), headers: { 'X-Test': 'yes', Upgrade: 'evil', Host: 'evil.test' } });
  const request = fixture.requests.filter((r) => r.path === '/ws/hello').pop();
  assert.equal(request.headers['x-test'], 'yes');
  assert.equal(request.headers.upgrade, 'websocket');
  assert.notEqual(request.headers.host, 'evil.test');
  stream.stop(); await all(stream);
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/hello'), headers: { 'X-Test': 'a\r\nInjected: 1' } }), /line break/);
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/hello'), headers: { 'Bad Name': 'a' } }), /not a valid header name/);
});

test('a refused handshake and a wrong accept key are explained and never open', async () => {
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/reject') }), (e) => e.status === 403 && /HTTP 403/.test(e.message));
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/badkey') }), /wrong key/);
});

test('pings are answered, and a message sent in fragments arrives as one', async () => {
  const ping = await openWebSocket({ url: wsUrl('/ws/ping') });
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(fixture.received.some((m) => m.path === '/ws/ping' && m.pong === 'are-you-there'));
  ping.stop(); await all(ping);
  const frag = await openWebSocket({ url: wsUrl('/ws/fragmented') });
  const [one] = await take(frag, 1);
  assert.equal(one.data, 'fragmented');
  frag.stop(); await all(frag);
});

test('a message larger than the limit stops the stream with an explanation', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/big'), limits: { maxMessageBytes: 1024 * 1024 } });
  const events = await all(stream);
  const error = events.find((e) => e.type === 'error');
  assert.ok(error);
  assert.equal(error.kind, 'protocol');
  assert.match(error.message, /larger than the limit/);
  assert.equal(events[events.length - 1].type, 'close');
  assert.equal(events[events.length - 1].clean, false);
});

test('a long message is kept as a preview with its real size', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/big'), limits: { maxMessageBytes: 8 * 1024 * 1024, previewBytes: 1000 } });
  const [message] = await take(stream, 1);
  assert.equal(message.size, 3 * 1024 * 1024);
  assert.equal(message.truncated, true);
  assert.equal(message.data.length, 1000);
  stream.stop(); await all(stream);
});

test('an abrupt close is reported as an unclean close, not a hang', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/abrupt') });
  const events = await all(stream);
  assert.equal(events[0].data, 'before the drop');
  const close = events[events.length - 1];
  assert.equal(close.type, 'close');
  assert.equal(close.clean, false);
  assert.equal(close.code, 1006);
});

test('the maximum duration ends a slow stream and says why', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/slow'), limits: { maxDurationMs: 1000 } });
  const started = Date.now();
  const events = await all(stream);
  assert.ok(Date.now() - started < 4000);
  assert.ok(events.filter((e) => e.type === 'message').length >= 3);
  assert.equal(events[events.length - 1].by, 'limit');
});

test('cancelling with a signal ends the stream with a cancelled error', async () => {
  const controller = new AbortController();
  const stream = await openWebSocket({ url: wsUrl('/ws/slow'), signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  const events = await all(stream);
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.kind, 'cancelled');
  assert.equal(error.error.name, 'AbortError');
});

test('a server close message ends the stream cleanly, and sending after close fails', async () => {
  const stream = await openWebSocket({ url: wsUrl('/ws/closer') });
  await stream.send('bye');
  const events = await all(stream);
  assert.deepEqual([events[0].type, events[0].clean, events[0].code, events[0].reason], ['close', true, 1000, 'bye']);
  await assert.rejects(stream.send('late'), /closed/);
});

test('the destination rule applies: an address outside the environment origin is refused before connecting', async () => {
  const policy = { origin: 'http://127.0.0.1:9', allowPrivate: true };
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/echo'), policy }), /no longer matches the selected environment/);
  const allowed = await openWebSocket({ url: wsUrl('/ws/hello'), policy: { origin: fixture.url, allowPrivate: true } });
  allowed.stop(); await all(allowed);
  await assert.rejects(openWebSocket({ url: wsUrl('/ws/echo'), policy: { origin: fixture.url, allowPrivate: false } }), /private address/);
});
