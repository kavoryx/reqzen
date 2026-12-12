const test = require('node:test');
const assert = require('node:assert/strict');
const { RingBuffer } = require('../../lib/streams/ringBuffer');
const { resolveLimits } = require('../../lib/streams/limits');

test('the default capacity is 10,000 events and the newest are kept', () => {
  const ring = new RingBuffer();
  assert.equal(ring.capacity, 10000);
  for (let i = 1; i <= 10050; i += 1) ring.push({ type: 'message', data: String(i) });
  assert.equal(ring.size, 10000);
  assert.equal(ring.dropped, 50);
  assert.equal(ring.toArray()[0].data, '51');
  assert.equal(ring.toArray()[9999].data, '10050');
});

test('reading since a sequence number returns what is new, in order, and counts what was missed', () => {
  const ring = new RingBuffer(5);
  for (let i = 1; i <= 8; i += 1) ring.push({ n: i });
  const first = ring.since(0);
  assert.deepEqual(first.events.map((e) => e.n), [4, 5, 6, 7, 8]);
  assert.equal(first.missed, 3);
  assert.equal(first.last, 8);
  const next = ring.since(6, 1);
  assert.deepEqual(next.events.map((e) => e.n), [7]);
  assert.equal(next.missed, 0);
  assert.deepEqual(ring.since(8).events, []);
});

test('capacity and limits are bounded', () => {
  assert.equal(new RingBuffer(0).capacity, 1);
  assert.equal(new RingBuffer(10 ** 9).capacity, 100000);
  assert.equal(new RingBuffer('x').capacity, 10000);
  const limits = resolveLimits({ maxDurationMs: 10 ** 12, maxMessageBytes: 1, bufferEvents: -3 });
  assert.equal(limits.maxDurationMs, 60 * 60 * 1000);
  assert.equal(limits.maxMessageBytes, 1024);
  assert.equal(limits.bufferEvents, 10000);
  assert.equal(resolveLimits().maxDurationMs, 10 * 60 * 1000);
});
