const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../fixtures/servers/stream');
const { createStreamSessions, exportEvents, MAX_SESSIONS } = require('../../lib/streams/sessions');

let fixture;
test.before(async () => { fixture = await start(); });
test.after(async () => { await fixture.close(); });

const wait = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };
const ws = (path) => `${fixture.url.replace('http:', 'ws:')}${path}`;

test('a session connects, sends, receives, and Stop closes it; the buffer keeps both directions', async () => {
  const sessions = createStreamSessions();
  const { id } = sessions.open({ protocol: 'websocket', url: ws('/ws/echo') });
  await wait(() => sessions.poll(id).state === 'open');
  await sessions.send(id, { data: 'ping-1' });
  const seen = await wait(() => { const p = sessions.poll(id); return p.events.some((e) => e.type === 'message') ? p : null; });
  assert.deepEqual(seen.events.map((e) => e.type).slice(0, 3), ['open', 'sent', 'message']);
  assert.equal(seen.sent, 1); assert.equal(seen.received, 1);
  sessions.stop(id);
  const done = await wait(() => { const p = sessions.poll(id); return p.state === 'closed' ? p : null; });
  const close = done.events[done.events.length - 1];
  assert.deepEqual([close.type, close.by, close.clean], ['close', 'user', true]);
  await assert.rejects(sessions.send(id, { data: 'late' }), /not open/);
});

test('polling returns only what is new, and the ring buffer cap drops the oldest and says how many', async () => {
  const sessions = createStreamSessions();
  const { id } = sessions.open({ protocol: 'websocket', url: ws('/ws/burst'), limits: { bufferEvents: 50 } });
  const done = await wait(() => { const p = sessions.poll(id, 0, 1000); return p.total >= 300 ? sessions.poll(id, 0, 1000) : null; });
  assert.equal(done.events.length, 50);
  assert.ok(done.dropped >= 250);
  assert.ok(done.missed >= 250);
  const again = sessions.poll(id, done.last);
  assert.deepEqual(again.events, []);
  sessions.stop(id);
});

test('a refused connection leaves a closed session with the reason in its buffer', async () => {
  const sessions = createStreamSessions();
  const { id } = sessions.open({ protocol: 'websocket', url: ws('/ws/reject') });
  const p = await wait(() => { const x = sessions.poll(id); return x.state === 'closed' ? x : null; });
  const error = p.events.find((e) => e.type === 'error');
  assert.equal(error.kind, 'handshake');
  assert.match(error.message, /HTTP 403/);
});

test('only a few streams can be open at once; a finished one makes room', async () => {
  const sessions = createStreamSessions();
  const ids = [];
  for (let i = 0; i < MAX_SESSIONS; i += 1) ids.push(sessions.open({ protocol: 'sse', url: `${fixture.url}/sse/slow` }).id);
  assert.throws(() => sessions.open({ protocol: 'sse', url: `${fixture.url}/sse/slow` }), /at once/);
  sessions.stop(ids[0]);
  await wait(() => sessions.poll(ids[0]).state === 'closed');
  assert.ok(sessions.open({ protocol: 'sse', url: `${fixture.url}/sse/slow` }).id);
  sessions.closeAll();
  assert.deepEqual(sessions.list(), []);
});

test('a secret the server echoes back is masked in what the page reads, and an unknown protocol is refused', async () => {
  const sessions = createStreamSessions({ redact: (text) => text.split('hello').join('[REDACTED]') });
  const { id } = sessions.open({ protocol: 'websocket', url: ws('/ws/hello') });
  const p = await wait(() => { const x = sessions.poll(id); return x.events.some((e) => e.type === 'message') ? x : null; });
  assert.equal(p.events.find((e) => e.type === 'message').data, '[REDACTED] from the server');
  assert.throws(() => sessions.open({ protocol: 'carrier-pigeon', url: 'x' }), /not available/);
  sessions.closeAll();
});

test('export writes one JSON object per line, or a readable log', () => {
  const events = [{ at: 0, type: 'open', status: 101 }, { at: 1000, type: 'sent', data: 'hi' }, { at: 2000, type: 'message', data: 'yo', event: 'tick' }, { at: 3000, type: 'close', by: 'user', reason: 'Stopped' }];
  const lines = exportEvents(events).trim().split('\n');
  assert.equal(lines.length, 4);
  assert.deepEqual(JSON.parse(lines[1]), events[1]);
  const text = exportEvents(events, 'text');
  assert.match(text, /1970-01-01T00:00:01.000Z > hi/);
  assert.match(text, /< \[tick\] yo/);
  assert.match(text, /· close: Stopped/);
  assert.equal(exportEvents([]), '');
});
