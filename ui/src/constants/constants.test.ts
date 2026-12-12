import test from 'node:test';
import assert from 'node:assert/strict';
import { methods } from './http.ts';
import { defaultApiFields } from './apiFields.ts';
import { defaultPreferences, defaultSettingsOrder } from './preferences.ts';

test('methods are the seven HTTP methods the app supports', () => {
  assert.deepEqual(methods, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
});

test('default API fields are unique and well formed', () => {
  const ids = defaultApiFields.map((f) => `${f.kind}:${f.key}`);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(defaultApiFields.every((f) => f.label && typeof f.visible === 'boolean'));
  assert.ok(ids.includes('operation:httpMethod') && ids.includes('operation:pathTemplate'));
});

test('default settings order has no duplicates and preferences have the expected sections', () => {
  assert.equal(new Set(defaultSettingsOrder).size, defaultSettingsOrder.length);
  assert.ok(defaultSettingsOrder.includes('appearance'));
  assert.equal(typeof defaultPreferences.useAccessTokenByDefault, 'boolean');
  assert.ok(defaultPreferences.shortcuts.send);
});
