const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../../lib/session/store');

const file = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-session-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return path.join(dir, 'session.json'); };
const tab = (id, extra = {}) => ({ id, workspaceId: 'ws-1', operationId: `op-${id}`, title: `Get ${id}`, dirty: true, draft: { environmentId: 'dev', values: { id: '7' }, document: '', headers: 'Accept: application/json', body: { mode: 'json', text: '{"a":1}' }, useAccessToken: false, acceptIncomplete: false }, ...extra });

test('a saved session comes back with tabs, active tab and unsaved edits', (t) => {
  const f = file(t);
  store.save(f, { activeId: 'b', tabs: [tab('a'), tab('b')] }, 123);
  const back = store.load(f);
  assert.equal(back.activeId, 'b');
  assert.deepEqual(back.tabs.map((x) => x.id), ['a', 'b']);
  assert.equal(back.tabs[1].draft.values.id, '7');
  assert.equal(back.tabs[1].dirty, true);
  assert.equal(back.savedAt, 123);
});

test('secrets are left out of drafts: sensitive values, secret header lines and secret-looking strings', (t) => {
  const f = file(t);
  const secret = tab('a');
  secret.draft.values = { id: '7', apiToken: 'FAKE-token-value-1234567890' };
  secret.draft.headers = 'Accept: application/json\nAuthorization: Bearer FAKE-bearer-abcdefghijklmnop\nX-Trace: 1';
  secret.draft.body = { mode: 'json', text: '{"password":"FAKE-pass-1234"}', fields: [{ name: 'clientSecret', value: 'FAKE-secret-1234' }] };
  store.save(f, { tabs: [secret] });
  const raw = fs.readFileSync(f, 'utf8');
  for (const bad of ['FAKE-token-value', 'FAKE-bearer', 'FAKE-secret-1234']) assert.ok(!raw.includes(bad), bad);
  const back = store.load(f).tabs[0].draft;
  assert.equal(back.values.id, '7');
  assert.equal(back.headers, 'Accept: application/json\nX-Trace: 1');
});

test('limits: the file holds up to fifty tabs, no repeated ids, one oversized draft is dropped but the tab stays', (t) => {
  const f = file(t);
  const many = Array.from({ length: 70 }, (_, i) => tab(`t${i}`));
  many.push(tab('t0'));
  assert.equal(store.MAX_TABS, 50);
  assert.equal(store.sanitize({ tabs: many }).tabs.length, store.MAX_TABS);
  // The default of 20 open tabs fits with room to spare.
  assert.equal(store.sanitize({ tabs: many.slice(0, 20) }).tabs.length, 20);
  const big = tab('big');
  big.draft.document = 'x'.repeat(20000);
  big.draft.body = { text: 'y'.repeat(store.MAX_DRAFT_BYTES) };
  const kept = store.sanitize({ tabs: [big] }).tabs[0];
  assert.equal(kept.draft, null);
  assert.equal(kept.dirty, false);
  store.save(f, { tabs: [big] });
  assert.equal(store.load(f).tabs.length, 1);
});

test('damaged, newer or missing files give an empty session, and the active tab must exist', (t) => {
  const f = file(t);
  assert.deepEqual(store.load(f).tabs, []);
  fs.writeFileSync(f, '{not json');
  assert.deepEqual(store.load(f).tabs, []);
  fs.writeFileSync(f, JSON.stringify({ version: 99, tabs: [tab('a')] }));
  assert.deepEqual(store.load(f).tabs, []);
  assert.equal(store.sanitize({ activeId: 'zzz', tabs: [tab('a')] }).activeId, 'a');
  store.save(f, { tabs: [tab('a')] });
  store.clear(f);
  assert.deepEqual(store.load(f).tabs, []);
});

test('a tab with no draft is clean, and bad entries are ignored', () => {
  const out = store.sanitize({ tabs: [tab('a', { draft: null, dirty: true }), null, 7, { id: '', operationId: 'x' }, { id: 'c' }] });
  assert.equal(out.tabs.length, 1);
  assert.equal(out.tabs[0].dirty, false);
});
