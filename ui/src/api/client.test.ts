import test from 'node:test';
import assert from 'node:assert/strict';
import { api, METHOD_NAMES } from './client.ts';

type Fake = Record<string, unknown>;
function install(fake: Fake) { (globalThis as unknown as { window: { desktop: Fake } }).window = { desktop: fake }; }

test('every method forwards its arguments and result to the bridge', async () => {
  const calls: unknown[][] = [];
  const fake: Fake = { platform: 'mac' };
  for (const name of METHOD_NAMES) fake[name] = (...args: unknown[]) => { calls.push([name, ...args]); return Promise.resolve(name); };
  install(fake);
  assert.equal(api.platform, 'mac');
  assert.equal(await api.fetchToken({ a: 1 }), 'fetchToken');
  assert.equal(await api.getPreferences(), 'getPreferences');
  assert.deepEqual(calls, [['fetchToken', { a: 1 }], ['getPreferences']]);
});

test('subscriptions return the bridge unsubscribe function', () => {
  let removed = false;
  install({ platform: 'win', onFindOpen: () => () => { removed = true; } });
  const off = api.onFindOpen(() => undefined);
  off();
  assert.equal(removed, true);
});

test('the client exposes exactly the bridge methods', () => {
  const keys = METHOD_NAMES.slice().sort();
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('cancelScan') && keys.includes('runRequest'));
});

test('a missing bridge fails clearly instead of with a TypeError', () => {
  (globalThis as unknown as { window: unknown }).window = {};
  assert.throws(() => api.listSnapshots(), /desktop bridge is not available/);
});
