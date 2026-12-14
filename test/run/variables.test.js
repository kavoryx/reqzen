'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const load = async () => require('../../lib/run/variables.js');
const NOW = Date.UTC(2026, 11, 12, 10, 30, 0);

test('each built-in resolves to the right shape', async () => {
  const { resolveDynamic } = await load();
  const r = resolveDynamic('{{$timestamp}}|{{$isoDate}}|{{$uuid}}|{{$randomInt(5,9)}}|{{$randomString(8)}}', { seed: 1, now: NOW });
  assert.deepEqual(r.problems, []);
  const [ts, iso, uuid, int, str] = r.text.split('|');
  assert.equal(ts, String(Math.floor(NOW / 1000)));
  assert.equal(iso, '2026-12-12T10:30:00.000Z');
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(Number(int) >= 5 && Number(int) <= 9);
  assert.match(str, /^[A-Za-z0-9]{8}$/);
  assert.equal(r.values.length, 5);
});

test('the same seed gives the same values, a different seed does not', async () => {
  const { resolveDynamic } = await load();
  const text = '{{$uuid}} {{$randomInt(1,1000000)}} {{$randomString(12)}}';
  assert.equal(resolveDynamic(text, { seed: 42 }).text, resolveDynamic(text, { seed: 42 }).text);
  assert.notEqual(resolveDynamic(text, { seed: 42 }).text, resolveDynamic(text, { seed: 43 }).text);
});

test('without a seed two resolutions differ', async () => {
  const { resolveDynamic } = await load();
  assert.notEqual(resolveDynamic('{{$uuid}}').text, resolveDynamic('{{$uuid}}').text);
});

test('an unknown name is an error and the text is left alone', async () => {
  const { resolveDynamic } = await load();
  const r = resolveDynamic('a {{$uuid}} b {{$nope}}', { seed: 1 });
  assert.equal(r.text, 'a {{$uuid}} b {{$nope}}');
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /not a known dynamic value/);
});

test('badly written values are errors, not empty strings', async () => {
  const { resolveDynamic } = await load();
  for (const bad of ['{{$randomInt(9,1)}}', '{{$randomInt(a,b)}}', '{{$randomInt(1)}}', '{{$randomString(0)}}', '{{$randomString(999)}}', '{{$randomString}}', '{{$uuid(1)}}']) {
    const r = resolveDynamic(bad, { seed: 1 });
    assert.equal(r.problems.length, 1, bad);
    assert.equal(r.text, bad);
  }
});

test('$env gives only a non-secret value that is set', async () => {
  const { resolveDynamic } = await load();
  const env = { REGION: 'eu', API_KEY: 'x', AUTH_TOKEN: 'y', EMPTY: '' };
  assert.equal(resolveDynamic('{{$env.REGION}}', { env }).text, 'eu');
  assert.match(resolveDynamic('{{$env.API_KEY}}', { env }).problems[0], /looks like a secret/);
  assert.match(resolveDynamic('{{$env.AUTH_TOKEN}}', { env }).problems[0], /looks like a secret/);
  assert.match(resolveDynamic('{{$env.MISSING}}', { env }).problems[0], /not set/);
  assert.match(resolveDynamic('{{$env.EMPTY}}', { env }).problems[0], /not set/);
  assert.match(resolveDynamic('{{$env.lower}}', { env }).problems[0], /not a valid/);
  assert.match(resolveDynamic('{{$env.REGION}}').problems[0], /not set/);
});

test('plain text and ordinary {{name}} variables are not touched', async () => {
  const { resolveDynamic } = await load();
  assert.equal(resolveDynamic('GET /orders/{{orderId}} costs $5').text, 'GET /orders/{{orderId}} costs $5');
  assert.deepEqual(resolveDynamic('').values, []);
});

test('dynamicTokens lists what a text uses', async () => {
  const { dynamicTokens } = await load();
  assert.deepEqual(dynamicTokens('{{$uuid}} and {{ $randomInt(1,2) }} and {{plain}}'), ['{{$uuid}}', '{{ $randomInt(1,2) }}'.trim()]);
});

test('a captured-value token is left for the substitution layer, not reported as unknown', async () => {
  const { resolveDynamic } = await load();
  const r = resolveDynamic('/o/{{$capture.orderId}} {{$uuid}}', { seed: 1 });
  assert.deepEqual(r.problems, []);
  assert.ok(r.text.startsWith('/o/{{$capture.orderId}} '));
});
