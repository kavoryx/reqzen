const test = require('node:test');
const assert = require('node:assert/strict');

test('resolves environment values, safely escapes JSON strings and refuses unavailable mappings', async () => {
  const { resolveVariables } = await import('../ui/src/requestVariables.mjs');
  const values = [{ id: 'v1', name: 'orderId', value: 'shared', byEnvironment: { dev: 'a"b' } }];
  assert.equal(resolveVariables('id={{orderId}}', values, 'dev'), 'id=a"b');
  assert.deepEqual(JSON.parse(resolveVariables('{"id":"{{orderId}}"}', values, 'dev', [], '', true)), { id: 'a"b' });
  assert.equal(resolveVariables('{{accessToken}}', values, 'dev'), '{{accessToken}}');
  assert.deepEqual(JSON.parse(resolveVariables('{"token":"{{accessToken}}","other":"<TOKEN>"}', values, 'dev', [], '', true, 'a"b')),
    { token: 'a"b', other: 'a"b' });
  assert.throws(() => resolveVariables('{{missing}}', values, 'dev'), /not defined/);
  assert.throws(() => resolveVariables('{{orderId}}', values, 'dev', [
    { variableId: 'v1', workspaceId: 'ws', environmentId: 'dev', lastError: 'missing' },
  ], 'ws'), /unavailable/);
  assert.throws(() => resolveVariables('{{orderId}}', values, 'dev', [
    { variableId: 'v1', workspaceId: 'other', environmentId: 'dev', lastError: 'missing' },
  ], 'ws'), /unavailable/);
});
