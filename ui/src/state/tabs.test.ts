import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TABS, activate, closeOthers, closeTab, dirtyCount, draftsEqual, emptyTabs, fromSession, markClean, moveTab, openTab, retitle, setDraft, tabTitle, toSession, type TabDraft } from './tabs.ts';

const draft = (id = '7'): TabDraft => ({ environmentId: 'dev', values: { id }, document: '', headers: '', body: null, useAccessToken: false, acceptIncomplete: false });
const open = (state = emptyTabs, op = 'a') => openTab(state, { workspaceId: 'ws', operationId: op, title: op }, `tab-${op}`);

test('opening the same request again just brings its tab forward', () => {
  let s = open().state;
  s = open(s, 'b').state;
  assert.equal(s.activeId, 'tab-b');
  const again = open(s, 'a');
  assert.equal(again.state.tabs.length, 2);
  assert.equal(again.state.activeId, 'tab-a');
});

test('closing the active tab selects the next, or the previous when it was last, or none', () => {
  let s = open().state;
  for (const op of ['b', 'c']) s = open(s, op).state;
  s = activate(s, 'tab-b');
  s = closeTab(s, 'tab-b');
  assert.equal(s.activeId, 'tab-c');
  s = closeTab(s, 'tab-c');
  assert.equal(s.activeId, 'tab-a');
  s = closeTab(closeTab(s, 'nope'), 'tab-a');
  assert.deepEqual(s, emptyTabs);
});

test('at the limit the oldest tab without edits is replaced, and with edits everywhere the open is refused', () => {
  let s = emptyTabs;
  for (let i = 0; i < MAX_TABS; i += 1) s = open(s, `op${i}`).state;
  const replaced = open(s, 'extra');
  assert.equal(replaced.state.tabs.length, MAX_TABS);
  assert.ok(!replaced.state.tabs.some((t) => t.id === 'tab-op0'));
  for (const t of s.tabs) s = setDraft(s, t.id, draft(), true);
  const refused = open(s, 'extra2');
  assert.equal(refused.refused, true);
  assert.equal(refused.state, s);
});

test('drafts mark a tab dirty, markClean keeps the draft, and unknown ids change nothing', () => {
  let s = open().state;
  s = setDraft(s, 'tab-a', draft(), true);
  assert.equal(dirtyCount(s), 1);
  s = markClean(s, 'tab-a');
  assert.equal(dirtyCount(s), 0);
  assert.equal(s.tabs[0].draft?.values.id, '7');
  assert.equal(setDraft(s, 'nope', draft(), true), s);
  assert.equal(activate(s, 'nope'), s);
});

test('tabs move, retitle and close-others', () => {
  let s = open().state;
  for (const op of ['b', 'c']) s = open(s, op).state;
  s = moveTab(s, 'tab-c', 0);
  assert.deepEqual(s.tabs.map((t) => t.id), ['tab-c', 'tab-a', 'tab-b']);
  assert.equal(moveTab(s, 'tab-c', 99).tabs[2].id, 'tab-c');
  assert.equal(retitle(s, 'tab-a', 'Renamed').tabs[1].title, 'Renamed');
  assert.deepEqual(closeOthers(s, 'tab-a').tabs.map((t) => t.id), ['tab-a']);
});

test('titles are short and fall back to method and path', () => {
  assert.equal(tabTitle('', 'GET', '/orders'), 'GET /orders');
  assert.equal(tabTitle('x'.repeat(60), 'GET', '/a').length, 40);
});

test('a session round trips and bad input is repaired, not trusted', () => {
  let s = open().state;
  s = setDraft(open(s, 'b').state, 'tab-b', draft('9'), true);
  const back = fromSession(JSON.parse(JSON.stringify(toSession(s))));
  assert.deepEqual(back, s);
  const repaired = fromSession({ activeId: 'zzz', tabs: [{ id: 'x', operationId: 'o', dirty: true }, { id: 'x', operationId: 'o2' }, null, { id: '' }] });
  assert.equal(repaired.tabs.length, 1);
  assert.equal(repaired.tabs[0].dirty, false);
  assert.equal(repaired.activeId, 'x');
  assert.deepEqual(fromSession(undefined), emptyTabs);
});

test('draftsEqual compares by content', () => {
  assert.equal(draftsEqual(draft(), draft()), true);
  assert.equal(draftsEqual(draft('1'), draft('2')), false);
  assert.equal(draftsEqual(null, draft()), false);
  assert.equal(draftsEqual(null, null), true);
});
