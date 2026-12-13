const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldBroadcast, installBroadcast } = require('../lib/broadcast');

test('only saves of shared items are broadcast, and failed saves are not', () => {
  for (const c of ['env:save', 'env:delete', 'env:overrideReset', 'variables:save', 'customRequests:delete', 'library:save', 'library:import', 'confirmations:save']) assert.equal(shouldBroadcast(c, { ok: true }), true, c);
  for (const c of ['preferences:save', 'session:save', 'request:run', 'env:list', 'variables:list', 'library:get', 'library:export', 'confirmations:list', 'confirmations:required', 'chat:send']) assert.equal(shouldBroadcast(c, {}), false, c);
  assert.equal(shouldBroadcast('env:save', { ok: false }), false);
});

test('the other windows are told, the one that saved is not, and the result is returned unchanged', async () => {
  const sent = [];
  const win = (name) => ({ name, isDestroyed: () => false, webContents: { send: (c) => sent.push([name, c]) } });
  const a = win('a'); const b = win('b'); const gone = { isDestroyed: () => true, webContents: { send() { throw new Error('closed'); } } };
  const handlers = {};
  const ipc = { handle(channel, fn) { handlers[channel] = fn; } };
  installBroadcast(ipc, () => [a, gone, b]);
  ipc.handle('variables:save', async () => ({ ok: true, v: 1 }));
  ipc.handle('variables:list', async () => ({ variables: [] }));
  assert.deepEqual(await handlers['variables:save']({ sender: a.webContents }, {}), { ok: true, v: 1 });
  ipc.handle('env:save', () => ({ ok: true }));
  assert.deepEqual(handlers['env:save']({ sender: a.webContents }, {}), { ok: true });
  assert.deepEqual(sent.map((x) => x[1]).length, 2);
  sent.length = 1;
  assert.deepEqual(sent, [['b', 'workspace:changed']]);
  await handlers['variables:list']({ sender: a.webContents });
  assert.equal(sent.length, 1);
  ipc.handle('library:get', () => ({ library: {} }));
  ipc.handle('confirmations:list', () => ({ environments: [] }));
  handlers['library:get']({ sender: b.webContents });
  handlers['confirmations:list']({ sender: b.webContents });
  assert.equal(sent.length, 1);
});
