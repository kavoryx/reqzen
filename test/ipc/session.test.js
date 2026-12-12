// Session IPC (S70) through the real main process: save, load after a restart, and clear.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');

const tab = (id) => ({ id, workspaceId: 'ws-1', operationId: `op-${id}`, title: `Get ${id}`, dirty: true, draft: { environmentId: 'dev', values: { id: '7' }, document: '', headers: '', body: null, useAccessToken: false, acceptIncomplete: false } });

test('a session saved by one run of the app is there for the next, and clearing empties it', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-session-ipc-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const first = await loadMain({ userData });
  assert.deepEqual((await first.call('session:load')).session.tabs, []);
  const saved = await first.call('session:save', { session: { activeId: 'b', tabs: [tab('a'), tab('b')] } });
  assert.deepEqual({ ok: saved.ok, tabs: saved.tabs }, { ok: true, tabs: 2 });
  const second = await loadMain({ userData });
  const back = (await second.call('session:load')).session;
  assert.equal(back.activeId, 'b');
  assert.equal(back.tabs[0].draft.values.id, '7');
  assert.equal((await second.call('session:clear')).ok, true);
  assert.deepEqual((await second.call('session:load')).session.tabs, []);
});
